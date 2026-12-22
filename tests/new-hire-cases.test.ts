// Cases found on real repos on 22 Dec: an interactive CLI that starts and waits for input, and a Mentor model that
// thinks out loud before answering.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-cases-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");

const repoDir = path.join(tmp, "cli-repo");
fs.mkdirSync(repoDir, { recursive: true });
fs.writeFileSync(path.join(repoDir, "README.md"), "# CLI\n\n```bash\npython student_management.py\n```\n");

const { runRepoCheck } = await import("../src/runner.js");
const { mentorAnswer } = await import("../src/tools.js");

test("an interactive app that prints its menu and meets the end of input counts as started", async () => {
  const r = await runRepoCheck(
    { nightId: "c", owner: "x", repo: `file://${repoDir}`, image: "docker.io/library/python:3.12-slim", runId: "c-cli-3.12" },
    {
      event: () => {},
      run: async () => ({
        exitCode: 1, timedOut: false, durationMs: 3000, lastStep: 1, stderrTail: "",
        stdoutTail: "1. Add student\n5. Exit\nChoose an option (1-5): Traceback (most recent call last):\n  File \"/work/student_management.py\", line 80, in main\nEOFError: EOF when reading a line\n",
      }),
      mentor: async () => null,
    },
  );
  assert.equal(r.status, "pass");
});

test("the Mentor's answer line is kept and its thinking out loud is dropped", () => {
  const raw = "<thought>*   Repository: `x`\n*   The log shows pip failing...</thought>\n**cause: requirements file is missing; fix: doc**\n";
  assert.equal(mentorAnswer(raw), "cause: requirements file is missing; fix: doc");
  assert.equal(mentorAnswer("<thought>still thinking, cut off"), null);
  assert.equal(mentorAnswer("I think it is a network issue."), null);
});
