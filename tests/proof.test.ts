// The night log as proof: what was finished before a kill is never done again.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proofOf, proofWords, readEvents } from "../src/proof.js";

const step = (repo: string, n: number, msg: string) => ({ kind: "STEP", repo, step: `${n}/5`, msg });
const result = (runId: string) => ({ kind: "RESULT", repo: "app", step: null, msg: "pass on python:3.14-slim", data: { runId } });
const whole = (repo: string) => [step(repo, 1, "clone: abc1234"), step(repo, 2, "read: README.md (90 chars)"), step(repo, 3, "plan: 2 steps"), step(repo, 4, "attempt on python:3.14-slim: passed in 9 s"), step(repo, 5, "diagnose: nothing to diagnose, setup passed")];
const chaos = { kind: "CHAOS", repo: null, step: null, msg: "planned kill -9 #1" };
const ended = { kind: "RESTART", repo: null, step: null, msg: "shift process ended (exit 137); supervisor restarts it in 10 s" };
const picked = { kind: "RESTART", repo: null, step: null, msg: "picked up night-x: 2 repos" };
const resume = { kind: "RESUME", repo: "app", step: null, msg: 'continued night-x-app-3.14 after "plan"; skipped 3 finished step(s): clone, read, plan' };

test("a kill in the middle of a check: it goes on, and nothing is done twice", () => {
  const events = [...whole("app").slice(0, 3), chaos, ended, picked, resume, ...whole("app").slice(3), result("night-x-app-3.14"), ...whole("shop"), result("night-x-shop-3.14")];
  assert.deepEqual(proofOf(events), { kills: 1, restarts: 1, resumed: 1, checks: 2, steps: 10, repeated: [] });
  assert.equal(proofWords(proofOf(events)), "1 planned kill, 1 restart, 1 check went on at the step that was cut off.\n2 checks with 10 steps. Finished work that ran again: none.");
});

test("a finished step that runs again after a restart is found", () => {
  for (const name of ["me/app", "file://C:\\x\\app"]) assert.match(proofOf([...whole(name), ...whole(name)]).repeated[0], /^app: "clone" ran again/);
  const events = [...whole("me/app").slice(0, 3), chaos, picked, resume, ...whole("me/app"), result("night-x-app-3.14")];
  assert.deepEqual(proofOf(events).repeated, ['app: "clone" ran again after it was finished', 'app: "read" ran again after it was finished', 'app: "plan" ran again after it was finished']);
  assert.match(proofWords(proofOf(events)), /Finished work that ran again: app: "clone" ran again after it was finished; /);
});

test("the log counts, not what the crew says: a kill between finishing a step and saving it makes that step run again", () => {
  const early = { ...resume, msg: 'continued night-x-app-3.14 after "read"; skipped 2 finished step(s): clone, read' };
  const events = [...whole("app").slice(0, 3), chaos, picked, early, ...whole("app").slice(2), result("night-x-app-3.14")];
  assert.deepEqual(proofOf(events).repeated, ['app: "plan" ran again after it was finished']);
});

test("a check that has its result and is done again is found", () => {
  const p = proofOf([...whole("app"), result("night-x-app-3.14"), chaos, picked, ...whole("app"), result("night-x-app-3.14")]);
  assert.deepEqual(p.repeated, ["night-x-app-3.14 was checked twice"]);
});

test("a check that was given up starts from the beginning: that is not finished work done twice", () => {
  const gaveUp = { kind: "ERROR", repo: "app", step: null, msg: "The check itself failed: no space left on device" };
  assert.deepEqual(proofOf([...whole("app").slice(0, 4), gaveUp, ...whole("app"), result("a")]), { kills: 0, restarts: 0, resumed: 0, checks: 1, steps: 9, repeated: [] });
});

test("the log on disk: a line that a kill cut off is left out, no file is an empty night", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nh-proof-")), file = path.join(dir, "events.jsonl");
  assert.deepEqual(readEvents(file), []);
  const night = [...whole("app"), result("a"), chaos, chaos, picked, resume, resume, ...whole("shop"), result("b"), chaos, picked];
  fs.writeFileSync(file, `${night.slice(0, 7).map((e) => JSON.stringify(e)).join("\n")}\n{"kind":"STEP","repo":"ap\n${night.slice(7).map((e) => JSON.stringify(e)).join("\n")}\n`);
  assert.deepEqual(readEvents(file), JSON.parse(JSON.stringify(night)));
  assert.equal(proofWords(proofOf(readEvents(file))), "3 planned kills, 2 restarts, 2 checks went on at the step that was cut off.\n2 checks with 10 steps. Finished work that ran again: none.");
  const twice = [...whole("app"), result("a"), ...whole("app"), result("a"), ...whole("app"), result("a")];
  assert.match(proofWords(proofOf(twice)), /^0 planned kills, 0 restarts, 0 checks went on.*\n3 checks with 15 steps\. Finished work that ran again: a was checked twice; a was checked twice\.$/);
});

test("the next check starts from the beginning again, a resumed fix is not a check, an empty log is no error", () => {
  const events = [resume, ...whole("app").slice(3), result("a"), ...whole("app"), result("b"), { kind: "RESUME", repo: "app", step: null, msg: 'continued the fix 0123456789ab after "guard"; skipped 3 finished step(s): branch, tirion, guard' }];
  assert.deepEqual(proofOf(events), { kills: 0, restarts: 0, resumed: 1, checks: 2, steps: 7, repeated: [] });
  assert.equal(proofWords(proofOf([])), "No check was finished in this night, so there is nothing to prove.");
});
