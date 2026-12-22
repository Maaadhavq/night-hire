import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-fixer-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");

const { tryFix } = await import("../src/fixer.js");

const result = {
  runId: "n-x-3.14", repo: "x", image: "docker.io/library/python:3.14-slim", status: "fail" as const,
  cause: "no-wheel-for-python", fixKind: "code", fingerprint: "abc123def456", confident: true,
  summary: "an old pin has no build for Python 3.14", finishedAt: new Date().toISOString(),
};

test("a failure that already has an open PR is never fixed twice", async () => {
  fs.mkdirSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes"), { recursive: true });
  fs.writeFileSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", "abc123def456.json"), JSON.stringify({ pr: { number: 7, url: "u" } }));
  const events: string[] = [];
  let shCalls = 0;
  await tryFix(result, { nightId: "n", owner: "o", event: (k, _r, _s, m) => events.push(`${k} ${m}`) }, {
    sh: () => { shCalls++; return { code: 0, out: "" }; },
    tirion: async () => { throw new Error("must not run"); },
    run: async () => { throw new Error("must not run"); },
    gate: async () => "OK",
    sleep: async () => {},
  });
  assert.equal(shCalls, 0);
  assert.ok(events.some((e) => e.startsWith("SKIP") && e.includes("#7")));
});

test("low-confidence or needs-you failures are not handed to Tirion", async () => {
  let called = false;
  await tryFix({ ...result, fingerprint: "zzz", confident: false }, { nightId: "n", owner: "o", event: () => {} }, {
    sh: () => { called = true; return { code: 0, out: "" }; },
    tirion: async () => { called = true; throw new Error("no"); },
    run: async () => { throw new Error("no"); },
    gate: async () => "OK",
    sleep: async () => {},
  });
  assert.equal(called, false);
});
