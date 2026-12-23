// Tirion's turn: asked once per try, carried over limits, committed by the crew.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-tirion-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, setFile } = await import("./helpers/world.js");
const { jobIn, commitTurn, NIGHT } = await import("./helpers/job.js");
const { headSha, git, lastTurn, sendBack } = await import("../src/fix/job.js");
const { isResting } = await import("../src/fix/models.js");
const { loadRecord, countFix } = await import("../src/fix/records.js");
const { tirionTurn } = await import("../src/fix/tirion.js");
const { checkpointPath } = await import("../src/runner.js");
const { saveJson } = await import("../src/state.js");

// Made-up keys, put together here so that no file of the project holds anything that looks like one.
const GOOGLE_KEY = ["AIza", "SyFAKEFAKEFAKEFAKEFAKE_1"].join("");
const GITHUB_KEY = ["ghp", "abcdefghijklmnopqrstuvwxyz0123"].join("_");
const raise = (dir: string) => setFile(dir, "requirements.txt", "pydantic==2.12.0\n");
const start = async (name: string, fp: string) => {
  const w = world(tmp, name, { "requirements.txt": "pydantic==2.10.4\n" });
  return { w, job: await jobIn(w, fp) };
};

test("the first turn: the failure as a task, the edit as a commit that says who made it", async () => {
  const { w, job } = await start("first", "c00000000001");
  w.turns = [raise];
  assert.deepEqual(await tirionTurn(job), { next: "go" });
  assert.match(w.asked[0].task, /got stuck at setup step 1/);
  assert.equal(w.asked[0].worktreeDir, job.dir);
  assert.equal(w.asked[0].model, "gemini-3.5-flash-lite");
  const message = git(job, "log", "-1", "--format=%B").out;
  assert.match(message, /^Night Hire: raise pydantic from 2\.10\.4 to 2\.12\.0\n\nTirion session: sess_1\nAttempt: 1\n\nNight-Hire-Task: c00000000001/);
  assert.equal(loadRecord("c00000000001").sessionId, "sess_1");
  assert.ok(w.events.some((e) => e.startsWith("FIX Tirion is fixing c00000000001: A pinned version")), w.events.join("\n"));
  // The crew was killed before Omega saved the step: Tirion isn't asked again.
  assert.deepEqual(await tirionTurn(job), { next: "go" });
  assert.equal(w.asked.length, 1);
});

test("a half-finished edit from a killed run is thrown away", async () => {
  const { w, job } = await start("half", "c00000000002");
  setFile(job.dir, "requirements.txt", "pydan");
  setFile(job.dir, "junk.txt", "x");
  w.turns = [(dir) => { assert.ok(!fs.existsSync(path.join(dir, "junk.txt"))); raise(dir); }];
  await tirionTurn(job);
  assert.deepEqual(git(job, "diff", "--name-only", "HEAD~1..HEAD").out.trim().split("\n"), ["requirements.txt"]);
});

test("a commit that was sent back gets another turn with the feedback", async () => {
  const { w, job } = await start("again", "c00000000003");
  raise(job.dir);
  await commitTurn(job, 1);
  sendBack(job, { by: "guard", progress: false, feedback: "Keep the comment." });
  w.turns = [(dir) => setFile(dir, "requirements.txt", "# why\npydantic==2.12.0\n")];
  await tirionTurn(job);
  assert.match(w.asked[0].task, /Keep the comment\./);
  assert.doesNotMatch(w.asked[0].task, /The end of the error output/);
  assert.equal(lastTurn(job), 2);
  assert.ok(w.events.some((e) => /^FIX Tirion gets another try at c00000000003/.test(e)));
});

test("Tirion's own files never get into the commit, and keys never into the record", async () => {
  const { w, job } = await start("own", "c00000000004");
  w.turns = [(dir) => { raise(dir); fs.mkdirSync(path.join(dir, ".tirion")); setFile(dir, ".tirion/state.json", "{}"); setFile(dir, ".night-hire-task.lock", "1"); return { stdoutTail: `used ${GOOGLE_KEY} and ${GITHUB_KEY}` }; }];
  await tirionTurn(job);
  assert.equal(git(job, "show", "--name-only", "--format=", "HEAD").out.trim(), "requirements.txt");
  assert.equal(loadRecord("c00000000004").tirionTail, "used [key] and [key]");
});

test("what the check saw: all of it for the lookups, the end of it for Tirion", async () => {
  const { w, job } = await start("facts", "c00000000008");
  const content = { errors: "2x AnError: boom", stdoutTail: `OUT-START ${"o".repeat(2000)} OUT-END`, stderrTail: `error: failed-wheel-build-for-install\n╰─> pydantic-core\n${"e".repeat(3000)} ERR-END` };
  saveJson(checkpointPath(job.state.failure.runId), { state: { nodes: { attempt: { content } } } });
  w.turns = [raise];
  await tirionTurn(job);
  const { task } = w.asked[0];
  assert.match(task, /The errors, most frequent first:\n2x AnError: boom\s+The last lines:/);
  assert.ok(task.includes("OUT-END") && task.includes("ERR-END"), task);
  assert.ok(!task.includes("OUT-START") && !task.includes("failed-wheel-build"), task);
  assert.match(task, /Facts, checked just now: /);
  assert.ok(w.events.some((e) => e.startsWith("FIX looked up for Tirion: ")), w.events.join("\n"));
});

test("why it gets another try, in words; and a commit of Tirion's own is a change too", async () => {
  const { w, job } = await start("words", "c00000000009");
  raise(job.dir);
  await commitTurn(job, 1);
  for (const [by, what] of [["guard", "the guard refused"], ["sonarqube", "SonarQube found"], ["new hires", "the last new hire hit"]] as const) {
    sendBack(job, { by, progress: true, feedback: `feedback by ${by}` });
    w.turns = [(dir) => { setFile(dir, "notes.txt", by); for (const args of [["add", "."], ["commit", "-qm", "my own"]]) spawnSync("git", ["-C", dir, ...args]); }];
    assert.deepEqual(await tirionTurn(job), { next: "go" });
    assert.ok(w.events.includes(`FIX Tirion gets another try at c00000000009, with what ${what}`), w.events.join("\n"));
    assert.ok(w.asked.at(-1).task.includes(`feedback by ${by}`));
  }
  assert.equal(lastTurn(job), 4);
});

test("an overloaded model rests and the next one goes on; a permission question is answered; no key gets into the log", async () => {
  const other = "night-20261225-0200", w = world(tmp, "busy", { "requirements.txt": "pydantic==2.10.4\n" });
  const job = await jobIn(w, "c0000000000a", {}, { nightId: other });
  w.turns = [
    () => ({ status: "failed", stdoutTail: "UNAVAILABLE: 503 This model is currently experiencing high demand." }),
    () => ({ status: "failed", stdoutTail: "tirion requested permission: shell" }),
    (dir) => { raise(dir); return { status: "failed", durationMs: 61_000, stdoutTail: `wrote it\nerror: limit reached with ${GOOGLE_KEY}\nbye` }; },
  ];
  assert.deepEqual(await tirionTurn(job), { next: "go" });
  assert.deepEqual(w.asked.map((a) => [a.model, a.resume]), [["gemini-3.5-flash-lite", undefined], ["gemini-3.1-flash-lite", undefined], ["gemini-3.1-flash-lite", "sess_2"]]);
  assert.deepEqual(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"].map((m) => isResting(other, m)), [true, false]);
  assert.ok(w.events.includes("FIX Tirion stopped (failed) after 61 s: error: limit reached with [key]"), w.events.join("\n"));
});

test("no change: the failure goes to a person", async () => {
  const { w, job } = await start("none", "c00000000005");
  const before = headSha(job);
  assert.deepEqual(await tirionTurn(job), { next: "stop" });
  assert.equal(headSha(job), before);
  assert.deepEqual([loadRecord("c00000000005").status, loadRecord("c00000000005").reason], ["needs-you", "Tirion made no change"]);
  assert.ok(w.events.some((e) => /made no change/.test(e)));
});

test("a per-minute limit is waited out in the same session", async () => {
  const { w, job } = await start("minute", "c00000000006");
  const naps: number[] = [];
  (w.ops as any).sleep = async (ms: number) => { naps.push(ms); };
  w.turns = [() => ({ status: "failed", stdoutTail: "RESOURCE_EXHAUSTED next: wait 58s, then retry" }), raise];
  await tirionTurn(job);
  assert.deepEqual(naps, [63_000]);
  assert.deepEqual(w.asked.map((a) => a.resume), [undefined, "sess_1"]);
});

// What Google and Tirion said on 23 December, 19:21, shortened: the free limit was smaller than one request.
const atLimit = (steps: string) => () => ({
  status: "failed",
  stdoutTail: `tirion: failed after 51s, ${steps}, gemma-4-26b-a4b-it, session sess_1\nerror: provider request failed: Google rejected request (RESOURCE_EXHAUSTED): Quota exceeded for metric: free_tier_input_token_count, limit: 16000, model: gemma-4-26b, description: Generate content input tokens per minute limit exceeded on Free Tier. Please retry in 58.9s.`,
});

test("a limit that not even one request fits into: one wait, then this model rests and the next one goes on", async () => {
  const [first, second] = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"], night = "night-20261226-0200";
  const w = world(tmp, "tight", { "requirements.txt": "pydantic==2.10.4\n" });
  const job = await jobIn(w, "c0000000000b", {}, { nightId: night });
  const naps: number[] = [];
  (w.ops as any).sleep = async (ms: number) => { naps.push(ms); };
  const stuck = atLimit("no tool calls"), slow = atLimit("2 tool calls");
  w.turns = [stuck, stuck, stuck, slow, slow, raise];
  assert.deepEqual(await tirionTurn(job), { next: "go" });
  assert.deepEqual(w.asked.map((a) => [a.model, a.resume !== undefined]), [[first, false], [first, true], [second, false], [second, true], [second, true], [second, true]], "a model that gets somewhere keeps its session");
  assert.deepEqual(naps, [64_000, 64_000, 64_000, 64_000]);
  assert.deepEqual([first, second].map((m) => isResting(night, m)), [true, false]);
  assert.ok(w.events.includes(`FIX ${first} stays at its per-minute limit; Tirion continues on the next model`), w.events.join("\n"));
});

test("every free model at its limit: the fix waits, and is not handed to a person", async () => {
  const w = world(tmp, "full", { "requirements.txt": "pydantic==2.10.4\n" });
  const job = await jobIn(w, "c0000000000c", {}, { nightId: "night-20261227-0200" });
  (w.ops as any).sleep = async () => {};
  w.turns = Array(8).fill(atLimit("no tool calls"));
  await assert.rejects(tirionTurn(job), (e: any) => e.constructor.name === "Pause");
  assert.equal(w.asked.length, 8, "each of the four models twice");
  assert.equal(loadRecord("c0000000000c").status, "waiting");
});

test("without a free model the fix waits where it is and gives its place back", async () => {
  const { w, job } = await start("wait", "c00000000007");
  countFix(NIGHT, "wait", 1);
  const daily = () => ({ status: "failed", stdoutTail: "RESOURCE_EXHAUSTED limit: 500 per day. Please retry in 14h." });
  w.turns = [daily, daily, daily, daily];
  await assert.rejects(tirionTurn(job), (e: any) => e.constructor.name === "Pause");
  assert.equal(w.asked.length, 4);
  assert.ok(isResting(NIGHT, "gemini-3.5-flash-lite"));
  assert.equal(loadRecord("c00000000007").status, "waiting");
  assert.equal(countFix(NIGHT, "wait", 0), 0);
  await assert.rejects(tirionTurn(job));
  assert.equal(w.asked.length, 4, "nobody is asked while all of them rest");
});
