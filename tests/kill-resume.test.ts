// Pull the plug for real: a check runs in a child process and is killed with SIGKILL while its container step is
// running, so Omega's tool journal is left with that step "started". The resumed check must run the step again and
// finish, not stop as "indeterminate".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-kill-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");

const repoDir = path.join(tmp, "fake-repo");
fs.mkdirSync(repoDir, { recursive: true });
fs.writeFileSync(path.join(repoDir, "README.md"), "# Fake\n\n```bash\npip install -r requirements.txt\n```\n");
fs.writeFileSync(path.join(repoDir, "requirements.txt"), "requests==2.32.3\n");

const runner = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "runner.ts");
const check = { nightId: "k", owner: "x", repo: `file://${repoDir}`, image: "docker.io/library/python:3.14-slim", runId: "k-repo-3.14" };
const child = path.join(tmp, "child.mts");
fs.writeFileSync(child, `
import { runRepoCheck } from ${JSON.stringify(runner)};
await runRepoCheck(${JSON.stringify(check)}, {
  event: () => {},
  // The container step: announce it, then hang until the parent kills this process.
  run: () => { console.log("CONTAINER-STEP-RUNNING"); return new Promise(() => {}); },
  mentor: async () => null,
});
`);

test("after a real kill -9 during the container step, the resumed check runs the step again and finishes", async () => {
  const proc = spawn(process.execPath, ["--import", "tsx", child], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the child never reached the container step")), 60_000);
    proc.stdout.on("data", (d) => {
      if (String(d).includes("CONTAINER-STEP-RUNNING")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  proc.kill("SIGKILL");
  await new Promise((r) => proc.on("exit", r));

  const { runRepoCheck } = await import("../src/runner.js");
  const events: string[] = [];
  const r = await runRepoCheck(check, {
    event: (kind: string, _repo: string | null, _step: string | null, msg: string) => events.push(`${kind} ${msg}`),
    run: async () => ({ exitCode: 0, timedOut: false, durationMs: 10, lastStep: 1, stdoutTail: "ok", stderrTail: "" }),
    mentor: async () => null,
  });
  assert.equal(r.status, "pass", `expected the resumed check to finish, got ${r.status}: ${r.summary}\n${events.join("\n")}`);
  assert.equal(r.resumed, true);
  assert.ok(events.some((e) => e.startsWith("RESUME")));
});
