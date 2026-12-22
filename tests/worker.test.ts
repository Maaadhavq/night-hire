import { test, describe } from "node:test";
import assert from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runTirionFix } from "../src/worker.js";

describe("worker", () => {
  test("succeeded with sessionId from fake cli", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "tirion-test-"));
    const fakeCliPath = path.join(tmp, "fake-cli.js");
    await fs.writeFile(fakeCliPath, `console.log("tirion: session sess_test123");
process.exit(0);
`);

    const worktreeDir = await fs.mkdtemp(path.join(os.tmpdir(), "worktree-"));
    const res = await runTirionFix({
      worktreeDir,
      task: "fix bug",
      timeoutSec: 10,
      model: "test-model",
      command: `${process.execPath} ${fakeCliPath}`,
    });

    assert.strictEqual(res.status, "succeeded");
    assert.strictEqual(res.sessionId, "sess_test123");
    assert(res.durationMs >= 0);
  });

  test("timed out with sleeper cli", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "tirion-test-"));
    const fakeCliPath = path.join(tmp, "sleeper.js");
    await fs.writeFile(fakeCliPath, `setTimeout(() => {}, 10000);
`);

    const worktreeDir = await fs.mkdtemp(path.join(os.tmpdir(), "worktree-"));
    const res = await runTirionFix({
      worktreeDir,
      task: "sleep task",
      timeoutSec: 1,
      model: "test-model",
      command: `${process.execPath} ${fakeCliPath}`,
    });

    assert.strictEqual(res.status, "timed_out");
  });
});
