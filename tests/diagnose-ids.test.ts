// Every failure of the night of 23 Dec 2026, with the output lines that matter. Its id names the branch, the pull request
// and the record of its fix. If an id changed, the crew would open a second pull request for the same problem.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { diagnose, noInstructions } from "../src/diagnose.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const failures = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "failures.json"), "utf8"));

for (const f of failures) {
  test(`${f.project}, step ${f.step}: ${f.want.cause}, ${f.want.fingerprint}`, () => {
    const d = f.noInstructions ? noInstructions(f.project, true) : diagnose({ repo: f.project, step: f.step, stdoutTail: f.stdoutTail, stderrTail: f.stderrTail, errors: f.errors });
    assert.deepEqual({ cause: d.cause, fixKind: d.fixKind, fingerprint: d.fingerprint, summary: d.summary }, f.want);
    assert.equal(d.confident, true);
  });
}

const why = (stdoutTail: string, over: object = {}) => diagnose({ repo: "r", step: "2", stdoutTail, stderrTail: "", ...over });

test("a step that ran out of time: a build that was still running, a slow download, or just too slow", () => {
  const build = why("  Preparing metadata (pyproject.toml): still running...", { timedOut: true });
  assert.deepEqual([build.cause, build.fixKind, build.summary], ["no-wheel-for-python", "code", "No ready-made build for this Python: pip tried to compile one and ran out of time."]);
  const slow = why("Collecting torch\n  Downloading torch-2.9.0-cp314-cp314-manylinux_2_28_x86_64.whl (888.1 MB)", { timedOut: true });
  assert.deepEqual([slow.cause, slow.fixKind, slow.summary], ["network", "infra", "Downloads were too slow: the step ran out of time mid-download."]);
  assert.equal(why("     ━━━━━━━━━━━ 310.2/888.1 MB 1.2 MB/s eta 0:08:01", { timedOut: true }).cause, "network");
  const long = why("training epoch 3", { timedOut: true });
  assert.deepEqual([long.cause, long.fixKind, long.confident], ["too-slow", "needs-you", true]);
});

test("the network, and a failure nobody knows", () => {
  assert.deepEqual([why("npm ERR! network request failed, reason: read ECONNRESET").cause, why("npm ERR! network request failed, reason: read ECONNRESET").summary], ["network", "The connection dropped or timed out."]);
  const odd = why("Segmentation fault", { errors: "ZorkError: the lamp is off (3 times)" });
  assert.deepEqual([odd.cause, odd.fixKind, odd.confident], ["unknown", "needs-you", false]);
  assert.equal(odd.summary, "Setup failed for a reason the rules don't know. The most frequent error: ZorkError: the lamp is off (3 times)");
});

test("keys and settings in the words real apps use", () => {
  for (const line of ["OPENAI_API_KEY is not set", "RuntimeError: Missing API key for Sarvam", "Environment variable DATABASE_URL is required", "pydantic_core._pydantic_core.ValidationError: 2 validation errors for Settings", "GroqError: The api_key client option must be set"]) assert.equal(why(line).cause, "needs-secret", line);
  for (const line of ["the monkey is missing", "set the table", "KeyError: 'price'"]) assert.equal(why(line).cause, "unknown", line);
});

test("the order of the rules counts, not the order of the lines", () => {
  assert.equal(why("ModuleNotFoundError: No module named 'x'\nerror: metadata-generation-failed").cause, "no-wheel-for-python");
  assert.equal(why("2 failed, 5 passed in 3.10s\nOSError: libgomp.so.1: cannot open shared object file").cause, "missing-system-library");
});

test("a very long log is read in no time", () => {
  const long = `${"=".repeat(4000)}\n${"7 failed ".repeat(4000)}\n${"Downloading ".repeat(4000)}\n${"a-".repeat(20_000)}`;
  const began = Date.now();
  why(long, { errors: long.slice(0, 4000) });
  assert.ok(Date.now() - began < 500, `took ${Date.now() - began} ms`);
});
