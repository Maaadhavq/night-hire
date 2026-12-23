// What the first real tickets showed: a change can stop being code without a new hire noticing, because a project's
// setup doesn't load every file. And a small model can make a change it is told, but not work one out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-parses-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { world, setFile, IMAGE } = await import("./helpers/world.js");
const { jobIn, commitTurn, NIGHT } = await import("./helpers/job.js");
const { parseError } = await import("../src/fix/parses.js");
const { guardFix } = await import("../src/fix/gatekeeper.js");
const { canDesign } = await import("../src/fix/models.js");
const { ticketId, tryTicket } = await import("../src/fix/ticket.js");
const { loadRecord } = await import("../src/fix/records.js");

const APP = "export function useHealth() {\n  let stop = false;\n  poll();\n  return () => { stop = true; };\n}\nexport const App = () => <main>{useHealth()}</main>;\n";
const BROKEN = APP.replace("{ stop = true; };", "{ stop = true; }.catch(() => {});");
const issue = { key: "k9", rule: "javascript:S9383", severity: "CRITICAL", type: "BUG", message: "Promises must be awaited.", file: "web/App.jsx", line: 4, effortMin: 5 };
const passed = (repo: string) => ({ runId: `${NIGHT}-${repo}-3.14`, repo, image: IMAGE("3.14"), status: "pass" as const, cause: "none", finishedAt: "2026-12-23T00:00:00Z" });
const give = (w: any) => tryTicket(passed(w.name), { nightId: NIGHT, owner: "o", event: w.event }, w.ops);

test("it says where a file stops being code", () => {
  assert.equal(parseError("web/App.jsx", APP), null);
  assert.match(parseError("web/App.jsx", BROKEN)!, /^line 4: \S/);
  for (const [file, good, bad] of [
    ["a.js", "await run();\nexport {};\n", "function (\n"],
    ["a.mjs", "export const a = 1;\n", "export const = 1;\n"],
    ["a.ts", "const a: number = 1;\ntype B = { c?: string };\n", "const a: = 1;\n"],
    ["a.tsx", "const a = <b title={`x`}>y</b>;\n", "const a = <b>;\n"],
    ["conf/a.json", '{ "a": [1, 2] }\n', '{ "a": [1, 2 }\n'],
    ["app/jobs.py", "async def f(x: int) -> int:\n    return x\n", "def f(:\n    return 1\n"],
  ]) {
    assert.equal(parseError(file, good), null, file);
    assert.match(parseError(file, bad) ?? "", /\S/, file);
  }
  assert.match(parseError("a.py", "x = 1\nif x\n    pass\n")!, /^line 2: \S/);
});

test("it only reads: nothing runs, and files of other kinds are none of its business", () => {
  const trap = path.join(tmp, "ran");
  assert.equal(parseError("a.py", `open(${JSON.stringify(trap)}, "w").write("x")\n`), null);
  assert.ok(!fs.existsSync(trap), "the file was run");
  for (const file of ["index.html", "Dockerfile", "README.md", "a.css", "requirements.txt"]) assert.equal(parseError(file, "<<< {{ no code (("), null, file);
});

test("a change that is no code any more goes back to Tirion, with the place", async () => {
  const w = world(tmp, "nocode", { "web/App.jsx": APP });
  const job = await jobIn(w, "e00000000001");
  setFile(job.dir, "web/App.jsx", BROKEN);
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "retry" });
  assert.match(job.state.redos[0].feedback, /web\/App\.jsx.*line 4/);
  assert.equal(job.state.redos[0].by, "guard");
  assert.ok(w.events.some((e) => /^GUARD rejected e00000000001: web\/App\.jsx .*line 4/.test(e)), w.events.join("\n"));
  setFile(job.dir, "web/App.jsx", APP.replace("poll();", "void poll();"));
  await commitTurn(job, 2);
  assert.deepEqual(guardFix(job), { next: "go" });
});

test("what could not be read before the change is not the change's fault", async () => {
  const w = world(tmp, "before", { "tsconfig.json": '{\n  // a comment\n  "a": 1\n}\n', "old.py": 'print "2"\n', "gone.js": "let a;\n" });
  const job = await jobIn(w, "e00000000002");
  setFile(job.dir, "tsconfig.json", '{\n  // a comment\n  "a": 2\n}\n');
  setFile(job.dir, "old.py", 'print "3"\n');
  fs.rmSync(path.join(job.dir, "gone.js"));
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "go" });
});

test("a ticket needs a model that can work out a change; the one on this computer can't", async () => {
  assert.deepEqual(["gemini-3.5-flash-lite", "gemma-4-26b-a4b-it", "google/gemini-3.5-flash-lite", "laptop/qwen3-8b-16k:latest", "ollama/x"].map(canDesign), [true, true, true, false, false]);
  const before = process.env.NIGHT_HIRE_FIX_MODELS;
  try {
    process.env.NIGHT_HIRE_FIX_MODELS = "laptop/qwen3-8b-16k:latest";
    const none = world(tmp, "nobody", { "web/App.jsx": APP });
    none.open = [issue];
    await give(none);
    assert.deepEqual([none.asked.length, none.events, loadRecord(ticketId(issue))], [0, [], null], "no ticket without somebody for it");

    process.env.NIGHT_HIRE_FIX_MODELS = "gemini-3.5-flash-lite,laptop/qwen3-8b-16k:latest";
    const w = world(tmp, "usedup", { "web/App.jsx": APP });
    const other = { ...issue, key: "k10" };
    w.open = [other];
    w.turns = [() => ({ status: "failed", stdoutTail: "429 RESOURCE_EXHAUSTED: quota exceeded for metric GenerateRequestsPerDay" })];
    await give(w).catch(() => {}); // it waits
    assert.deepEqual(w.asked.map((o) => o.model), ["gemini-3.5-flash-lite"], "the small model is not asked");
    assert.equal(loadRecord(ticketId(other)).status, "waiting");
    await give(w); // the good model rests: nothing to do, and nothing to say
    assert.equal(w.asked.length, 1);
  } finally {
    if (before === undefined) delete process.env.NIGHT_HIRE_FIX_MODELS; else process.env.NIGHT_HIRE_FIX_MODELS = before;
  }
});
