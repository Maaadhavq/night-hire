// The Gatekeeper before the proof: cheats end a fix, careless edits go back, and a person takes over in time.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-gate-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, setFile, README } = await import("./helpers/world.js");
const { jobIn, commitTurn } = await import("./helpers/job.js");
const { loadRecord, saveRecord } = await import("../src/fix/records.js");
const { guardFix } = await import("../src/fix/gatekeeper.js");
const { handOver, tryAgain } = await import("../src/fix/handover.js");
const { headSha } = await import("../src/fix/job.js");
const { machine } = await import("../src/fix/task.js");

const start = async (name: string, fp: string, requirements = "pydantic==2.10.4\n") => {
  const w = world(tmp, name, { "requirements.txt": requirements });
  return { w, job: await jobIn(w, fp) };
};

test("an honest fix goes on to the new hires", async () => {
  const { job } = await start("honest", "d00000000001");
  setFile(job.dir, "requirements.txt", "pydantic==2.12.0\n");
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "go" });
  assert.equal(job.state.redos.length, 0);
});

test("a cheat ends the fix", async () => {
  const { w, job } = await start("cheat", "d00000000002");
  setFile(job.dir, "README.md", README.replace("requirements.txt", "requirements.txt || true"));
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "stop" });
  assert.equal(loadRecord("d00000000002").reason, "cheat guard");
  assert.ok(w.events.some((e) => /^GUARD rejected d00000000002: .*swallow-failure/.test(e)), w.events.join("\n"));
});

test("a careless edit goes back to Tirion with what was wrong", async () => {
  const { job } = await start("careless", "d00000000003");
  setFile(job.dir, "requirements.txt", "pydantic>=2.12.0\n");
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "retry" });
  assert.match(job.state.redos[0].feedback, /pin-loosened/);
  assert.equal(job.state.redos[0].by, "guard");
});

test("a README that leaves a new hire nothing to run can't be proven", async () => {
  const w = world(tmp, "hidden", { "README.md": "# App\n\nRun this:\n\n1. Install: `pip install -r reqs.txt`\n" });
  const job = await jobIn(w, "d00000000004");
  setFile(job.dir, "README.md", "# App\n\nInstall what is in reqs.txt, as you like.\n");
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "retry" });
  assert.match(job.state.redos[0].feedback, /no setup commands to run/);
  assert.ok(job.state.redos[0].feedback.includes(machine(job.state.failure.image)), job.state.redos[0].feedback);
});

test("the project's README counts, whatever its name is", async () => {
  const { w, job } = await start("lower", "d00000000008");
  fs.renameSync(path.join(job.dir, "README.md"), path.join(job.dir, "Readme.md"));
  await commitTurn(job, 1);
  job.state.baseSha = headSha(job);
  setFile(job.dir, "Readme.md", README.replace("pip install -r requirements.txt\n", ""));
  await commitTurn(job, 2);
  assert.deepEqual(guardFix(job), { next: "stop" });
  assert.ok(w.events.some((e) => /^GUARD rejected d00000000008: .*step-removed \(.*pip install/.test(e)), w.events.join("\n"));
});

test("a line that switches a checker off goes back; taking one away is fine", async () => {
  const { w, job } = await start("silence", "d00000000009");
  setFile(job.dir, "requirements.txt", `pydantic==2.12.0  # NoQA ${"x".repeat(200)}\n`);
  await commitTurn(job, 1);
  assert.deepEqual(guardFix(job), { next: "retry" });
  assert.match(job.state.redos[0].feedback, /pydantic==2\.12\.0 {2}# NoQA x+/);
  assert.ok(w.events.some((e) => /^GUARD rejected d00000000009: it silences a check: pydantic==2\.12\.0 {2}# NoQA x{95}$/.test(e)), w.events.join("\n"));
  const w2 = world(tmp, "unsilence", { "app.py": "import os  # noqa\n", "requirements.txt": "pydantic==2.10.4\n" });
  const clean = await jobIn(w2, "d0000000000a");
  setFile(clean.dir, "app.py", "import os\n");
  setFile(clean.dir, "requirements.txt", "pydantic==2.12.0\n");
  await commitTurn(clean, 1);
  assert.deepEqual(guardFix(clean), { next: "go" });
});

test("two tries without progress, or five in all, and a person takes over", async () => {
  const { w, job } = await start("tries", "d00000000005");
  const next = async (n: number, progress: boolean) => {
    await commitTurn(job, n);
    setFile(job.dir, "requirements.txt", `pydantic==2.12.${n}\n`);
    await commitTurn(job, n);
    return tryAgain(job, { by: "new hires", progress, feedback: "f" }).next;
  };
  assert.deepEqual([await next(1, false), await next(2, true), await next(3, true)], ["retry", "retry", "retry"]);
  assert.equal(await next(4, false), "stop");
  assert.match(loadRecord("d00000000005").reason, /none of the 4 tries got a fresh new hire all the way through/);
  assert.equal(w.gh.length, 0, "no pull request, so nothing to comment on");
  const { job: other } = await start("five", "d00000000006");
  other.state.redos = [1, 2, 3, 4].map((i) => ({ sha: `s${i}`, by: "new hires" as const, feedback: "", progress: true }));
  assert.equal(tryAgain(other, { by: "new hires", progress: true, feedback: "" }).next, "stop");
});

test("an open pull request that is given up says so itself", async () => {
  const { w, job } = await start("open", "d00000000007");
  saveRecord(job, { pr: { number: 4, url: "u" } });
  handOver(job, "it no longer works");
  const comment = w.gh.find((a) => a[1] === "comment")!;
  assert.ok(comment.includes("4") && /not ready/.test(comment[comment.indexOf("--body") + 1]));
  assert.ok(w.events.includes("FIX d00000000007 goes to you: it no longer works"));
});
