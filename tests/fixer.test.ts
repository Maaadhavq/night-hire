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
  fs.writeFileSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", "abc123def456.json"), JSON.stringify({ fingerprint: "abc123def456", repo: "x", pr: { number: 7, url: "u" }, check: 2 }));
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

test("the second new hire plans like the first, and a README left with fewer commands can't be verified (22 Dec)", async () => {
  const { stepCheck } = await import("../src/fixer.js");
  const { planSteps } = await import("../src/tools.js");
  // inventory-management-api's README gives only inline commands: both new hires fall back to the obvious install.
  const before = "## How to Run\n1. Install dependencies: `pip install -r requirements.txt`\n";
  const after = "## How to Run\n1. Install dependencies (Python 3.12, 3.13, or 3.14): `pip install -r requirements.txt`\n";
  const b = planSteps(before, ["README.md", "requirements.txt"]).steps;
  const a = planSteps(after, ["README.md", "requirements.txt"]).steps;
  assert.deepEqual(a.map((s: any) => s.command), ["pip install -r requirements.txt"], "the verification must run the install");
  assert.equal(stepCheck(b.length, a.length), null);
  assert.match(String(stepCheck(1, 0)), /no setup commands/);
  assert.match(String(stepCheck(2, 1)), /1 setup commands; it gave 2 before/);
  assert.equal(stepCheck(0, 2), null);
  assert.match(String(stepCheck(0, 0)), /no setup commands/);
  assert.equal(planSteps("# Nothing here", ["README.md"]).steps.length, 0);
});

test("a stop on the free DAILY quota switches models; a per-minute limit does not", async () => {
  const { dailyQuotaUsedUp, fixModels, networkHiccup } = await import("../src/fixer.js");
  assert.equal(dailyQuotaUsedUp("429 RESOURCE_EXHAUSTED: You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500, model: gemini-3.5-flash-lite. Please retry in 14h52m."), true);
  assert.equal(dailyQuotaUsedUp('{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}'), true);
  assert.equal(dailyQuotaUsedUp("429 RESOURCE_EXHAUSTED quotaId GenerateRequestsPerMinutePerProjectPerModel-FreeTier limit: 15"), false);
  assert.equal(dailyQuotaUsedUp("error: tool call failed"), false);
  assert.deepEqual(fixModels(), ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemma-4-26b-a4b-it"]);
  const slow = { exitCode: 124, timedOut: false, durationMs: 900000, lastStep: 1, stderrTail: "", stdoutTail: "Downloading sqlalchemy-2.1.10-cp314-cp314-manylinux2014_x86_64.whl (4.7 MB)\n   ━━━━━━━━━━ 1.1/4.7 MB 28.8 kB/s eta 0:02:05" };
  assert.equal(networkHiccup("r", slow), true);
  assert.equal(networkHiccup("r", { ...slow, stdoutTail: "ERROR: No matching distribution found for foo" }), false);
});
