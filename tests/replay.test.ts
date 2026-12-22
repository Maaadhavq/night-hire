import test from "node:test";
import assert from "node:assert/strict";

test("the keyless replay kills a check mid-attempt, resumes it, and reports one repo that needs you", async () => {
  const { runReplay } = await import("../src/replay.js");
  const lines: string[] = [];
  const { log, report } = await runReplay((l) => lines.push(l));
  assert.match(log, /RESUME/);
  assert.match(log, /CHAOS/);
  assert.equal((log.match(/ 1\/5 /g) ?? []).length, 1, "the clone step must run only once");
  assert.match(report, /1 need you/);
});
