// The Shift Lead keeps watch after the first round: no re-check while nothing changed, a re-check on a new commit.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-pacing-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");

const repoDir = path.join(tmp, "watched-repo");
fs.mkdirSync(repoDir, { recursive: true });
fs.writeFileSync(path.join(repoDir, "README.md"), "# Watched\n\n```bash\npip install -r requirements.txt\n```\n");
fs.writeFileSync(path.join(repoDir, "requirements.txt"), "requests==2.32.3\n");
const git = (...args: string[]) => spawnSync("git", ["-C", repoDir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
git("init", "-q");
git("add", ".");
git("commit", "-q", "-m", "first");

const { runShift } = await import("../src/shift.js");

test("after round 1 the shift waits while nothing changes, and re-checks a repo once when it gets a new commit", async () => {
  const passing = async () => ({ exitCode: 0, timedOut: false, durationMs: 10, lastStep: 1, stdoutTail: "ok", stderrTail: "" });
  // A new commit lands 2.5 s into the shift.
  setTimeout(() => {
    fs.appendFileSync(path.join(repoDir, "README.md"), "\nUpdated.\n");
    git("commit", "-q", "-am", "second");
  }, 2500);
  const r = await runShift({
    hours: 0.0017, // about 6 s
    mode: "check",
    targets: [{ repo: `file://${repoDir}`, lang: "python" }],
    deps: { run: passing, mentor: async () => null },
    images: () => ["docker.io/library/python:3.13-slim"],
    sweep: async () => {},
    watchMinutes: 0.005, // look every 0.3 s
    recheckHours: 10,
    remoteHead: () => git("rev-parse", "HEAD").stdout.trim() || null,
  });
  const log = fs.readFileSync(path.join(process.env.NIGHT_HIRE_RUNS_DIR!, r.nightId, "night-shift.log"), "utf8");
  const results = log.split("\n").filter((l) => /\sRESULT\s/.test(l));
  assert.equal(results.length, 2, `expected the first check and one re-check, got:\n${log}`);
  assert.match(log, /RECHECK.*new commit/);
  assert.ok((log.match(/\sWAIT\s/g) ?? []).length >= 2, "waits between rounds");
});

test("a check that hit a network hiccup is tried again soon, not after the long re-check wait", async () => {
  let calls = 0;
  const flaky = async () => {
    calls++;
    return calls === 1
      ? { exitCode: 1, timedOut: false, durationMs: 10, lastStep: 1, stdoutTail: "::step 1::", stderrTail: "WARNING: Retrying... ReadTimeoutError: HTTPSConnectionPool(host='files.pythonhosted.org'): Read timed out." }
      : { exitCode: 0, timedOut: false, durationMs: 10, lastStep: 1, stdoutTail: "ok", stderrTail: "" };
  };
  fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "shift.json"), { force: true });
  const r = await runShift({
    hours: 0.0012, // about 4 s
    mode: "check",
    targets: [{ repo: `file://${repoDir}`, lang: "python" }],
    deps: { run: flaky, mentor: async () => null },
    images: () => ["docker.io/library/python:3.12-slim"],
    sweep: async () => {},
    watchMinutes: 0.005,
    recheckHours: 10,
    networkRetryMinutes: 0.01, // 0.6 s
    remoteHead: () => null,
  });
  const log = fs.readFileSync(path.join(process.env.NIGHT_HIRE_RUNS_DIR!, r.nightId, "night-shift.log"), "utf8");
  assert.match(log, /RESULT .*fail: network/);
  assert.match(log, /RECHECK .*network hiccup: trying again/);
  assert.match(log, /RESULT .*pass on python:3\.12-slim/);
});

test("round 1 is breadth-first, newest version first: every repo on the newest Python before any older one", async () => {
  // Repo folders of its own, so no check from an earlier test in this file can collide with these.
  const a = path.join(tmp, "order-a");
  const b = path.join(tmp, "order-b");
  fs.cpSync(repoDir, a, { recursive: true });
  fs.cpSync(repoDir, b, { recursive: true });
  fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "shift.json"), { force: true });
  fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "round.json"), { force: true });
  const r = await runShift({
    hours: 0.0008, // about 3 s
    mode: "check",
    targets: [{ repo: `file://${a}`, lang: "python" }, { repo: `file://${b}`, lang: "python" }],
    deps: { run: async () => ({ exitCode: 0, timedOut: false, durationMs: 5, lastStep: 1, stdoutTail: "ok", stderrTail: "" }), mentor: async () => null },
    images: () => ["docker.io/library/python:3.12-slim", "docker.io/library/python:3.14-slim"],
    sweep: async () => {},
    watchMinutes: 0.01,
    recheckHours: 10,
    remoteHead: () => null,
  });
  const log = fs.readFileSync(path.join(process.env.NIGHT_HIRE_RUNS_DIR!, r.nightId, "night-shift.log"), "utf8");
  const order = log
    .split("\n")
    .filter((l) => /\sRESULT\s/.test(l) && /order-[ab]/.test(l))
    .map((l) => `${/(order-[ab])/.exec(l)?.[1]} ${/python:(3\.\d+)/.exec(l)?.[1]}`);
  assert.deepEqual(order, ["order-a 3.14", "order-b 3.14", "order-a 3.12", "order-b 3.12"], log);
});
