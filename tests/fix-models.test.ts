// Which free model Tirion works with, and how long one that stopped rests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-models-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const m = await import("../src/fix/models.js");

test("why a model stopped: its daily quota, its per-minute limit, or a busy provider", () => {
  const daily = "429 RESOURCE_EXHAUSTED: You exceeded your current quota. Quota exceeded, limit: 500, model: gemini-3.5-flash-lite. Please retry in 14h52m.";
  const minute = "error: provider request failed: (RESOURCE_EXHAUSTED): You exceeded your current quota\n  next: wait 58s, then retry it in the session";
  const busy = "error: This model is currently experiencing high demand. Please try again later.";
  assert.deepEqual([daily, minute, busy].map(m.dailyQuotaUsedUp), [true, false, false]);
  assert.deepEqual([daily, minute, busy].map(m.perMinuteWait), [null, 63, null]);
  assert.deepEqual([daily, minute, busy].map(m.overloaded), [false, false, true]);
  assert.equal(m.dailyQuotaUsedUp('{"status":"RESOURCE_EXHAUSTED","quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}'), true);
  assert.equal(m.dailyQuotaUsedUp("RESOURCE_EXHAUSTED quotaId GenerateRequestsPerMinutePerProjectPerModel-FreeTier limit: 15"), false);
  for (const wait of ["9h3m", "23h12m", "1h"]) assert.equal(m.dailyQuotaUsedUp(`RESOURCE_EXHAUSTED: You exceeded your current quota. Please retry in ${wait}.`), true, `hours mean the day's quota: ${wait}`);
  assert.equal(m.perMinuteWait("429 rate limit"), 65, "no time given: a minute");
  assert.equal(m.perMinuteWait("429 rate limit, retry in 600s"), 120, "never more than two minutes at once");
  assert.equal(m.perMinuteWait("error: tool call failed"), null);
});

test("a model rests for a while, then it is asked again; each night has its own list", () => {
  assert.equal(m.isResting("n1", "a"), false);
  m.rest("n1", "a", 30);
  m.rest("n1", "b", -1);
  assert.deepEqual([m.isResting("n1", "a"), m.isResting("n1", "b"), m.isResting("n2", "a")], [true, false, false]);
});

test("the night's budget of Tirion sessions holds across restarts", () => {
  process.env.NIGHT_HIRE_TIRION_BUDGET = "2";
  assert.equal(m.tirionBudget(), 2);
  assert.deepEqual([m.takeSession("n1"), m.takeSession("n1"), m.takeSession("n1"), m.takeSession("n2")], [true, true, false, true]);
  delete process.env.NIGHT_HIRE_TIRION_BUDGET;
  assert.equal(m.tirionBudget(), 18);
});

test("the models can be chosen from outside", () => {
  assert.deepEqual(m.fixModels(), ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemma-4-26b-a4b-it"]);
  process.env.NIGHT_HIRE_FIX_MODELS = " x , ,y";
  assert.deepEqual(m.fixModels(), ["x", "y"]);
  delete process.env.NIGHT_HIRE_FIX_MODELS;
});
