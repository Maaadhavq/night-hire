// The five steps of a check, line by line as the night log shows them. The letter, the proof and the planned kills read these lines.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-tools-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { runRepoCheck } = await import("../src/runner.js");
const { planSteps, planScript, langOf } = await import("../src/tools.js");

let n = 0;
/** A project with these files, checked once by a played container. Returns the log lines, what the container was given, and the result. */
async function hire(files: Record<string, string>, run: object = {}, mentor: string | null = null, image = "docker.io/library/python:3.14-slim") {
  const dir = path.join(tmp, `app-${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  const lines: string[] = [], given: any[] = [], asked: string[] = [], data: any[] = [];
  const result = await runRepoCheck({ nightId: "t", owner: "me", repo: `file://${dir}`, image, runId: `t-app-${n}` }, {
    event: (kind: string, _repo: string | null, step: string | null, msg: string, d?: unknown) => { lines.push([kind, step, msg].filter(Boolean).join(" ")); if (d) data.push(d); },
    run: async (o: any) => { given.push(o); return { exitCode: 0, timedOut: false, durationMs: 12_400, lastStep: 2, stdoutTail: "", stderrTail: "", ...run }; },
    mentor: async (_repo: string, tails: string) => { asked.push(tails); return mentor; },
  });
  return { lines, given, asked, data, result, saved: () => fs.readFileSync(path.join(tmp, "work", "checkpoints", `t-app-${n}.json`), "utf8") };
}
const SHOP = { "README.md": "# Shop\n\nNeeds PostgreSQL: create a database called `shop`.\n\n```bash\npip install -r requirements.txt\nuvicorn app:app\n```\n", "requirements.txt": "uvicorn\n", ".env.example": "DATABASE_URL=postgresql://postgres:hunter2@localhost:5432/shop\n" };

test("a project that works, with the database its README asks for", async () => {
  const r = await hire(SHOP, { ready: "the app answered on port 8000", database: "ready" });
  assert.deepEqual(r.lines, [
    "STEP 1/5 clone: local",
    `STEP 2/5 read: README.md (${SHOP["README.md"].length} chars); it asks for PostgreSQL (database shop)`,
    "STEP 3/5 plan: 2 steps",
    "STEP 4/5 attempt on python:3.14-slim: passed, the app answered on port 8000 (with an empty PostgreSQL) in 12 s",
    "STEP 5/5 diagnose: nothing to diagnose, setup passed",
    "RESULT pass on python:3.14-slim",
  ]);
  const [o] = r.given;
  assert.deepEqual([o.image, o.runId, o.timeoutSec, o.database], ["docker.io/library/python:3.14-slim", `t-app-${n}`, 1800, "postgres/shop"]);
  assert.ok(o.repoDir.endsWith(path.join("clones", `t-app-${n}`)) && fs.existsSync(path.join(o.repoDir, "README.md")), "a fresh clone in the work folder");
  assert.match(o.script, /pip install -r requirements\.txt/);
  assert.deepEqual(r.data[0], { steps: ["1. pip install -r requirements.txt", "2. uvicorn app:app"] });
  assert.ok(!r.saved().includes("hunter2"), "a password from an example file never leaves the clone");
  assert.equal(r.result.status, "pass");
});

test("a failed step, with the cause and who can fix it", async () => {
  const r = await hire(SHOP, { exitCode: 1, lastStep: 1, durationMs: 28_000, database: "failed", stderrTail: "error: metadata-generation-failed\n╰─> pydantic-core" });
  assert.deepEqual(r.lines.slice(3), [
    "STEP 4/5 attempt on python:3.14-slim: failed at step 1 (exit 1) (PostgreSQL did not start: the crew's problem) in 28 s",
    "STEP 5/5 diagnose: no-wheel-for-python (code)",
    "RESULT fail: no-wheel-for-python on python:3.14-slim",
  ]);
  assert.deepEqual([r.result.failedStep, r.result.fixKind, r.result.confident, r.asked.length], ["1", "code", true, 0], "the Mentor is only asked when no rule matches");
});

test("out of time: the whole attempt, or one step that `timeout` stopped (exit code 124)", async () => {
  const whole = await hire(SHOP, { exitCode: null, timedOut: true, lastStep: 2, durationMs: 1_800_000 });
  assert.equal(whole.lines[3], "STEP 4/5 attempt on python:3.14-slim: timed out in 1800 s");
  const one = await hire(SHOP, { exitCode: 124, lastStep: 1 });
  assert.deepEqual([whole.result.cause, one.result.cause], ["too-slow", "too-slow"]);
});

test("an app that waits for the keyboard has started", async () => {
  const r = await hire(SHOP, { exitCode: 1, stdoutTail: "Choose an option: EOFError: EOF when reading a line" });
  assert.equal(r.lines[3], "STEP 4/5 attempt on python:3.14-slim: passed (the app started and waited for keyboard input) in 12 s");
  assert.equal(r.result.status, "pass");
});

test("a failure no rule knows goes to the Mentor, with the end of the output", async () => {
  const r = await hire(SHOP, { exitCode: 3, stdoutTail: "the lamp is off", errors: "ZorkError: no lamp" }, "cause: the lamp is off; fix: doc");
  assert.equal(r.lines[4], "STEP 5/5 diagnose: unknown (needs-you); Mentor: cause: the lamp is off; fix: doc");
  assert.deepEqual([r.result.mentor, r.result.confident], ["cause: the lamp is off; fix: doc", false]);
  assert.match(r.asked[0], /the lamp is off[\s\S]*ZorkError: no lamp/);
  const silent = await hire(SHOP, { exitCode: 3, stdoutTail: "the lamp is off" }, null);
  assert.equal(silent.lines[4], "STEP 5/5 diagnose: unknown (needs-you)");
});

test("a README without a command, or none at all: nothing is run, and a newcomer is stuck", async () => {
  const quiet = await hire({ "README.md": "# Quiz\n\nA quiz app.\n", "index.html": "<p>hi</p>" });
  assert.deepEqual(quiet.lines.slice(2, 5), ["STEP 3/5 plan: 0 steps; findings: no-setup-steps", "STEP 4/5 attempt: nothing to run, the README gives no commands", "STEP 5/5 diagnose: no-setup-steps (doc)"]);
  assert.deepEqual([quiet.given.length, quiet.result.status, quiet.result.failedStep], [0, "fail", "0"]);
  const none = await hire({ "index.html": "<p>hi</p>" });
  assert.equal(none.lines[1], "STEP 2/5 read: no README (0 chars)");
  assert.match(none.result.summary ?? "", /no README/);
});

test("no commands, but a file that says what to install: the obvious install, marked as inferred", () => {
  const plan = (files: string[], lang?: "python" | "node") => planSteps("# App\n\nAn app.\n", files, lang).steps.map((s) => `${s.command} (${s.source})`);
  assert.deepEqual(plan(["requirements.txt", "app.py"], "python"), ["pip install -r requirements.txt (inferred)"]);
  assert.deepEqual(plan(["package.json"], "node"), ["npm install (inferred)"]);
  assert.deepEqual([plan(["requirements.txt"], "node"), plan(["package.json"], "python")], [[], []]);
  assert.deepEqual([langOf("docker.io/library/node:22-slim"), langOf("docker.io/library/python:3.12-slim")], ["node", "python"]);
  assert.match(planScript(planSteps("# App\n", ["requirements.txt"])), /pip install -r requirements\.txt/);
});
