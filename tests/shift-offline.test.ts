// The internet is gone for a while: the crew waits for it instead of blaming the projects.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT } from "../src/bins.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-offline-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { runShift } = await import("../src/shift.js");

// "https://github.com/me/app" is this folder: git is told to look here, so the test needs no internet itself.
const dir = path.join(tmp, "me", "app");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "README.md"), "# App\n\n```bash\npip install -r requirements.txt\n```\n");
Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.file://${tmp}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/" });
for (const args of [["init", "-q", "-b", "main"], ["add", "."], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first"]]) spawnSync(GIT, ["-C", dir, ...args]);
const said: string[] = [];
const night = (repo: string, over: object) => {
  for (const f of ["shift.json", "round.json"]) fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, f), { force: true });
  fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "results"), { recursive: true, force: true });
  said.length = 0;
  return runShift({
    hours: 0.05, rounds: 1, mode: "check", owner: "me", targets: [{ repo, lang: "python" }], images: () => ["docker.io/library/python:3.14-slim"], sweep: async () => {}, remoteHead: () => null,
    deps: { run: async () => ({ exitCode: 0, timedOut: false, durationMs: 5, lastStep: 1, stdoutTail: "ok", stderrTail: "" }), mentor: async () => null },
    say: (kind: string, _repo: string | null, step: string | null, msg: string) => said.push([kind, step, msg].filter(Boolean).join(" ")),
    ...over,
  });
};

test("without internet no check starts; one line says so, one says it is back, then the check runs", async () => {
  let asked = 0;
  await night("app", { offlineMinutes: 0.002, online: async () => ++asked > 3 });
  assert.match(said[0], /^START /);
  assert.deepEqual(said.slice(1, 3), ["WAIT no internet: no checks until it is back", "WAIT the internet is back after 0 min"]);
  assert.match(said[3], /^STEP 1\/5 clone/);
  assert.equal(said.filter((l) => l.startsWith("WAIT")).length, 2);
  assert.ok(said.some((l) => l.startsWith("RESULT pass")), said.join("\n"));
  assert.equal(asked, 4);
});

test("the shift can end while the internet is still gone: no check, no result", async () => {
  const r = await night("app", { hours: 0.0003, offlineMinutes: 0.002, online: async () => false });
  assert.equal(r.checks, 0);
  assert.deepEqual(said.map((l) => l.split(" ")[0]), ["START", "WAIT", "END"]);
});

test("a project in a local folder needs no internet", async () => {
  const r = await night(`file://${dir}`, { online: async () => { throw new Error("must not be asked"); } });
  assert.equal(r.checks, 1);
  assert.ok(said.some((l) => l.startsWith("RESULT pass")), said.join("\n"));
});
