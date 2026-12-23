// A fix on disk: its branch, its receipts, and which of Tirion's turns made a commit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-job-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, setFile } = await import("./helpers/world.js");
const { jobIn, commitTurn } = await import("./helpers/job.js");
const j = await import("../src/fix/job.js");

test("a fix starts on its own branch in a fresh clone, and remembers where it started", async () => {
  const w = world(tmp, "fresh", { "requirements.txt": "a==1\n" });
  const job = await jobIn(w, "a00000000001");
  assert.equal(j.git(job, "rev-parse", "--abbrev-ref", "HEAD").out.trim(), "night-hire/fresh/a00000000001");
  assert.equal(job.state.baseSha, j.headSha(job));
  assert.equal(job.state.defaultBranch, "main");
  assert.equal(job.state.left, 1, "the README has 2 steps and the new hire stopped at step 1");
  assert.equal(job.state.seen.length, 1);
  assert.deepEqual(j.loadState("a00000000001"), job.state, "saved");
  setFile(job.dir, "leftover.txt", "from a killed run");
  j.takeBranch(job);
  assert.ok(!fs.existsSync(path.join(job.dir, "leftover.txt")), "always a new clone");
});

test("a branch that a killed run already pushed is taken over with its commits", async () => {
  const w = world(tmp, "pushed", { "requirements.txt": "a==1\n" });
  const job = await jobIn(w, "a00000000002");
  setFile(job.dir, "requirements.txt", "a==2\n");
  await commitTurn(job, 3);
  j.git(job, "push", "-q", "origin", job.state.branch);
  const base = job.state.baseSha;
  j.takeBranch(job);
  assert.equal(j.fileAt(job, "HEAD", "requirements.txt"), "a==2\n");
  assert.equal(job.state.baseSha, base, "the base is the default branch, not the fix");
  assert.equal(j.lastTurn(job), 3);
  assert.match(j.wholeDiff(job), /^\+a==2$/m);
});

test("a clone that fails stops the step", async () => {
  const w = world(tmp, "gone", {});
  const job = await jobIn(w, "a00000000003");
  job.ops.sh = () => ({ code: 128, out: "fatal: could not read from remote" });
  assert.throws(() => j.takeBranch(job), /clone failed/);
});

test("which turn made the last commit: 0 for the project's own commits, 1 when the old crew left no number", async () => {
  const w = world(tmp, "turns", {});
  const job = await jobIn(w, "a00000000004");
  assert.equal(j.lastTurn(job), 0);
  j.git(job, "commit", "-q", "--allow-empty", "-m", "Night Hire: x", "-m", "Night-Hire-Task: a00000000004");
  assert.equal(j.lastTurn(job), 1);
  j.git(job, "commit", "-q", "--allow-empty", "-m", "Night Hire: x", "-m", "Attempt: 4\n\nNight-Hire-Task: ffffffffffff");
  assert.equal(j.lastTurn(job), 0, "another fix's commit");
});

test("a finished piece of work is never done twice, even by the next process", async () => {
  const w = world(tmp, "once", {});
  const job = await jobIn(w, "a00000000005");
  let n = 0;
  const work = async () => ({ n: ++n });
  assert.deepEqual(await j.once(job, "a check", work), { n: 1 });
  assert.deepEqual(await j.once(job, "a check", work), { n: 1 });
  const next = j.openJob("a00000000005", w.ops as any, w.event);
  assert.deepEqual(await j.once(next, "a check", work), { n: 1 });
  await assert.rejects(j.once(next, "cut off", async () => { throw new Error("kill"); }), /kill/);
  assert.deepEqual(await j.once(next, "cut off", work), { n: 2 }, "no receipt for work that didn't finish");
  assert.throws(() => j.openJob("000000000000", w.ops as any, w.event), /no saved state/);
});

test("a commit is sent back once, however often the step runs", async () => {
  const w = world(tmp, "back", {});
  const job = await jobIn(w, "a00000000006");
  const redo = { by: "guard" as const, feedback: "keep the comment", progress: false };
  assert.deepEqual(j.sendBack(job, redo), { next: "retry" });
  j.sendBack(job, redo);
  assert.deepEqual(j.loadState("a00000000006")!.redos, [{ sha: j.headSha(job), ...redo }]);
});

test("the plan at a commit is what a new hire would follow there", async () => {
  const w = world(tmp, "plan", { "requirements.txt": "a==1\n", ".env.example": "DATABASE_URL=postgresql://me:x@localhost:5432/shop\n", "README.md": "# App\nNeeds PostgreSQL.\n\n```bash\npip install -r requirements.txt\n```\n" });
  const job = await jobIn(w, "a00000000007");
  const { plan, database } = j.planAt(job, "HEAD");
  assert.deepEqual(plan.steps.map((s) => s.command), ["pip install -r requirements.txt"]);
  assert.equal(database, "me/shop");
  assert.equal(j.fileAt(job, "HEAD", "nope.txt"), "");
  assert.ok(j.filesAt(job, "HEAD").includes("requirements.txt"));
  assert.match(j.readmeAt(job, "HEAD"), /Needs PostgreSQL/);
});

test("log lines carry the repo's name", async () => {
  const w = world(tmp, "says", {});
  const job = await jobIn(w, "a00000000008");
  job.log("FIX", "hello");
  assert.deepEqual(w.events, ["FIX hello"]);
});
