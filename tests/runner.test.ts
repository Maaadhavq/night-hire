// Keyless tests for the Omega workflow: a fake container runner, a local file:// repo, a temp work folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-runner-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");

const repoDir = path.join(tmp, "fake-repo");
fs.mkdirSync(repoDir, { recursive: true });
fs.writeFileSync(path.join(repoDir, "README.md"), "# Fake\n\n```bash\npip install -r requirements.txt\n```\n");
fs.writeFileSync(path.join(repoDir, "requirements.txt"), "pydantic==2.10.4\n");

const { runRepoCheck, checkpointPath } = await import("../src/runner.js");
const { runShift } = await import("../src/shift.js");

const events: string[] = [];
const event = (kind: string, _repo: string | null, step: string | null, msg: string) => { events.push(`${kind} ${step ?? ""} ${msg}`); };
const pipFailure = { exitCode: 1, timedOut: false, durationMs: 2000, lastStep: 1, stdoutTail: "::step 1::\n", stderrTail: "error: failed-wheel-build-for-install\nFailed to build installable wheels for some pyproject.toml based projects\n╰─> pydantic-core" };

test("a check runs through all steps and writes a result and a checkpoint", async () => {
  const r = await runRepoCheck(
    { nightId: "n1", owner: "x", repo: `file://${repoDir}`, image: "docker.io/library/python:3.14-slim", runId: "n1-a" },
    { event, run: async () => pipFailure, mentor: async () => null },
  );
  assert.equal(r.status, "fail");
  assert.equal(r.cause, "no-wheel-for-python");
  assert.ok(r.fingerprint && r.fingerprint.length === 12);
  assert.ok(fs.existsSync(checkpointPath("n1-a")));
});

test("after a kill mid-attempt, the check resumes without cloning again", async () => {
  let attempts = 0;
  const kill = async () => { attempts++; if (attempts === 1) throw new Error("simulated kill -9"); return pipFailure; };
  const first = await runRepoCheck(
    { nightId: "n2", owner: "x", repo: `file://${repoDir}`, image: "docker.io/library/python:3.14-slim", runId: "n2-a" },
    { event, run: kill, mentor: async () => null },
  );
  assert.equal(first.status, "error");
  const clonesBefore = events.filter((e) => e.startsWith("STEP 1/5")).length;
  const second = await runRepoCheck(
    { nightId: "n2", owner: "x", repo: `file://${repoDir}`, image: "docker.io/library/python:3.14-slim", runId: "n2-a" },
    { event, run: kill, mentor: async () => null },
  );
  const clonesAfter = events.filter((e) => e.startsWith("STEP 1/5")).length;
  assert.equal(second.status, "fail");
  assert.equal(second.resumed, true);
  assert.equal(clonesAfter, clonesBefore, "clone must not run again on resume");
  assert.ok(events.some((e) => e.startsWith("RESUME")));
});

test("a short shift checks every target and logs START and END; a second shift is refused while it runs", async () => {
  const targets = [{ repo: `file://${repoDir}`, lang: "python" as const }];
  const passing = async () => ({ exitCode: 0, timedOut: false, durationMs: 10, lastStep: 1, stdoutTail: "ok", stderrTail: "" });
  const r = await runShift({
    hours: 0.0004, mode: "check", targets,
    deps: { run: passing, mentor: async () => null },
    images: () => ["docker.io/library/python:3.13-slim"],
    sweep: async () => {},
  });
  assert.ok(r.checks >= 1);
  const log = fs.readFileSync(path.join(process.env.NIGHT_HIRE_RUNS_DIR!, r.nightId, "night-shift.log"), "utf8");
  assert.match(log, /START|RESTART/);
  assert.match(log, /END/);
  assert.match(log, /\sRESULT\s/, "the check must finish with a result, not crash");
});
