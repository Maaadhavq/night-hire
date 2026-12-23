// The proof: brand-new new hires on every version, each once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-hires-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, setFile, run, noWheel, IMAGE } = await import("./helpers/world.js");
const { jobIn, commitTurn, NIGHT } = await import("./helpers/job.js");
const { git, headSha, loadState } = await import("../src/fix/job.js");
const { saveJson } = await import("../src/state.js");
const { loadRecord } = await import("../src/fix/records.js");
const { newHires, networkHiccup } = await import("../src/fix/hires.js");

const noModule = run({ exitCode: 1, lastStep: 2, ready: "", stdoutTail: "ModuleNotFoundError: No module named 'psycopg'" });
const slow = run({ exitCode: 124, lastStep: 1, ready: "", stdoutTail: "Downloading sqlalchemy-2.1.10-cp314.whl (4.7 MB)\n   ━━━━━ 1.1/4.7 MB 28.8 kB/s eta 0:02:05" });
const start = async (name: string, fp: string) => {
  const w = world(tmp, name, { "requirements.txt": "pydantic==2.10.4\n" });
  const job = await jobIn(w, fp);
  setFile(job.dir, "requirements.txt", "pydantic==2.12.0\n");
  await commitTurn(job, 1);
  return { w, job };
};

test("the version that failed goes first, then the others; the proof is written down", async () => {
  const { w, job } = await start("all", "e00000000001");
  assert.deepEqual(await newHires(job), { next: "go" });
  assert.deepEqual(w.ran, [IMAGE("3.14"), IMAGE("3.12"), IMAGE("3.13")]);
  const { proven } = loadState("e00000000001")!;
  assert.deepEqual(proven!.provenOn, [IMAGE("3.14"), IMAGE("3.12"), IMAGE("3.13")]);
  assert.equal(proven!.proofs[0], "- `python:3.14-slim`: passed, the app answered on port 8000, in 1 s");
  assert.ok(w.events.includes("VERIFY second new hire on python:3.14-slim: passed, the app answered on port 8000 in 1 s"));
  await newHires(job);
  assert.equal(w.ran.length, 3, "a second look reads the receipts");
});

test("a change that got the new hire further is kept, and Tirion hears the next problem", async () => {
  const { w, job } = await start("next", "e00000000002");
  w.container = () => noModule;
  assert.deepEqual(await newHires(job), { next: "retry" });
  const [redo] = job.state.redos;
  assert.equal(redo.progress, true);
  assert.match(redo.feedback, /keep it/);
  assert.match(redo.feedback, /setup step 2, `uvicorn app:app`/);
  assert.match(redo.feedback, /`psycopg` comes from the PyPI package `psycopg\[binary\]`/);
  assert.match(redo.feedback, /\+pydantic==2\.12\.0/, "its change so far");
  await newHires(job);
  assert.deepEqual(job.state.redos, [redo], "the same verdict after a restart");
});

test("a change that did not help is said so", async () => {
  const { w, job } = await start("same", "e00000000003");
  w.container = () => ({ ...noWheel, stderrTail: noWheel.stderrTail });
  job.state.seen = ["no-wheel-for-python|x"];
  job.state.left = 0;
  assert.deepEqual(await newHires(job), { next: "retry" });
  assert.equal(job.state.redos[0].progress, false);
  assert.match(job.state.redos[0].feedback, /did not help/);
});

test("a version that worked before must still work; one that never did is only reported", async () => {
  const { w, job } = await start("others", "e00000000004");
  w.container = (read, image) => (image === IMAGE("3.12") ? noModule : read("requirements.txt").includes("2.12.0") || image === IMAGE("3.13") ? run() : noWheel);
  assert.deepEqual(await newHires(job), { next: "go" });
  assert.deepEqual(w.ran, [IMAGE("3.14"), IMAGE("3.12"), IMAGE("3.12"), IMAGE("3.13")], "3.12 without the fix as well");
  assert.match(job.state.proven!.proofs[1], /`python:3\.12-slim`: still stops at step 2, as it does without this change/);
  await newHires(job);
  assert.equal(w.ran.length, 4, "after a restart nothing runs again, the new hire without the fix included");
  const { w: w2, job: job2 } = await start("broke", "e00000000005");
  w2.container = (read, image) => (image === IMAGE("3.12") && read("requirements.txt").includes("2.12.0") ? noModule : run());
  assert.deepEqual(await newHires(job2), { next: "retry" });
  assert.match(job2.state.redos[0].feedback, /fixed python:3\.14-slim but broke python:3\.12-slim/);
});

test("tonight's own check of a version answers the question what happens without the fix", async () => {
  const { w, job } = await start("tonight", "e00000000008");
  const check = (tag: string, over: object) => saveJson(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "results", `${NIGHT}-tonight-${tag}.json`), { runId: `${NIGHT}-tonight-${tag}`, repo: "tonight", image: IMAGE(tag), commit: job.state.baseSha.slice(0, 7), finishedAt: "2026-12-23T00:00:00Z", ...over });
  check("3.12", { status: "fail", cause: "module-not-found", failedStep: "2" });
  check("3.13", { status: "fail", cause: "network", failedStep: "1" });
  w.container = (_read, image) => (image === IMAGE("3.14") ? run() : noModule);
  assert.deepEqual(await newHires(job), { next: "go" });
  assert.deepEqual(w.ran, [IMAGE("3.14"), IMAGE("3.12"), IMAGE("3.13"), IMAGE("3.13")], "a check that the network stopped answers nothing");
  assert.equal(job.state.proven!.proofs.length, 3);
});

test("each new hire gets a copy of its own commit and a name of its own; a Node project is only checked on Node", async () => {
  const w = world(tmp, "site", { "README.md": "# Site\n\n```bash\nnpm install\nnpm start\n```\n", "note.txt": "before\n" });
  const job = await jobIn(w, "e00000000009", { image: "docker.io/library/node:22-slim", cause: "module-not-found", failedStep: "2" });
  setFile(job.dir, "note.txt", "after\n");
  await commitTurn(job, 1);
  const seen: any[] = [], play = w.ops.run;
  (w.ops as any).run = async (o: any) => { seen.push({ ...o, note: fs.readFileSync(path.join(o.repoDir, "note.txt"), "utf8") }); return play(o); };
  assert.deepEqual(await newHires(job), { next: "go" });
  assert.deepEqual(w.ran, ["docker.io/library/node:22-slim"]);
  const [{ runId, repoDir, note, script }] = seen;
  assert.equal(note, "after\n");
  assert.notEqual(repoDir, job.dir);
  for (const part of ["verify", "e00000000009", headSha(job).slice(0, 7), "22"]) assert.ok(runId.includes(part), runId);
  assert.match(script, /npm install[^]*npm start/);
  assert.equal(job.state.proven!.proofs[0], "- `node:22-slim`: passed, the app answered on port 8000, in 1 s");
});

test("a first ticket that breaks the setup goes back in these words, with what the output said most often", async () => {
  const { w, job } = await start("ticket", "e0000000000a");
  job.state.ticket = { key: "k", rule: "python:S6903", severity: "MAJOR", type: "CODE_SMELL", message: "Don't.", file: "app.py", line: 1 };
  w.container = () => ({ ...noModule, errors: "ModuleNotFoundError: No module named 'psycopg' (3 times)", stdoutTail: `${"early ".repeat(400)}\n${noModule.stdoutTail}` });
  assert.deepEqual(await newHires(job), { next: "retry" });
  const { feedback, by } = job.state.redos[0];
  assert.equal(by, "new hires");
  assert.match(feedback, /^Your change broke the setup: before it, a brand-new new hire got all the way through\./);
  assert.match(feedback, /The errors in their output, most frequent first:\nModuleNotFoundError: No module named 'psycopg' \(3 times\)/);
  assert.match(feedback, /The end of their output:/);
  assert.ok(feedback.split("early").length < 170, "only the end of the output");
  assert.ok(git(job, "status", "--porcelain").out.trim() === "", "the clone itself stays as it was");
});

test("a problem only a person can solve ends the fix", async () => {
  const { w, job } = await start("person", "e00000000006");
  w.container = () => run({ exitCode: 97, lastStep: 2, ready: "", stdoutTail: 'psycopg2.OperationalError: connection to server at "localhost", port 5432 failed' });
  assert.deepEqual(await newHires(job), { next: "stop" });
  assert.equal(loadRecord("e00000000006").reason, "the next problem needs a person");
});

test("a slow network is tried once more, then the fix waits with what is already proven", async () => {
  assert.equal(networkHiccup("r", slow), true);
  assert.equal(networkHiccup("r", noModule), false);
  const { w, job } = await start("slow", "e00000000007");
  let online = false;
  w.container = (_read, image) => (image === IMAGE("3.12") && !online ? slow : run());
  await assert.rejects(newHires(job), (e: any) => e.constructor.name === "Pause");
  assert.deepEqual(w.ran, [IMAGE("3.14"), IMAGE("3.12"), IMAGE("3.12")]);
  online = true;
  assert.deepEqual(await newHires(job), { next: "go" });
  assert.equal(w.ran.length, 5, "3.14 isn't proven a second time");
});
