import test from "node:test";
import { diagnose } from "../src/diagnose.js";
import assert from "node:assert";

test("the Mentor's rule table names known setup failures", async () => {

  const repo = "test-repo";
  const step = "build";

  const result1 = diagnose({
    repo,
    step,
    stdoutTail: "ERROR: Failed to build installable wheels for some pyproject.toml based projects (pydantic-core)",
    stderrTail: "",
    findings: []
  });
  assert.strictEqual(result1.cause, "no-wheel-for-python");
  assert.ok(result1.confident);

  const result2 = diagnose({
    repo,
    step: "test",
    stdoutTail: "fatal error: header.h: No such file",
    stderrTail: "",
    findings: []
  });
  assert.strictEqual(result2.cause, "missing-system-library");

  const result3 = diagnose({
    repo,
    step,
    stdoutTail: "ModuleNotFoundError: No module named 'requests'",
    stderrTail: "",
    findings: []
  });
  assert.strictEqual(result3.cause, "module-not-found");

  // Check fingerprint consistency
  const result1b = diagnose({
    repo,
    step,
    stdoutTail: "ERROR: Failed to build installable wheels for some pyproject.toml based projects (pydantic-core)",
    stderrTail: "",
    findings: []
  });
  assert.strictEqual(result1.fingerprint, result1b.fingerprint);

  // Check different step gives different fingerprint
  const result1c = diagnose({
    repo,
    step: "deploy",
    stdoutTail: "ERROR: Failed to build installable wheels for some pyproject.toml based projects (pydantic-core)",
    stderrTail: "",
    findings: []
  });
  assert.notStrictEqual(result1.fingerprint, result1c.fingerprint);

  console.log("diagnose.test.ts passed");

});
