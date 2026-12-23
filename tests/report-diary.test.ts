// The night as a diary: fun to read, and every line is a real event of the night log.
import test from "node:test";
import assert from "node:assert/strict";
import { diary, unreachable } from "../src/report/diary.js";
import { readNight } from "../src/report/night.js";
import { busyNight, nightOnDisk } from "./helpers/night.js";

const lines = (n: ReturnType<typeof nightOnDisk>) => diary(readNight(n.input)).map((e) => `${e.time} ${e.text}`);
const AWAY = "The check itself failed: \"git clone failed: Cloning into '/home/me/x'...\nfatal: unable to access 'https://github.com/me/x/': Couldn't connect to server\"";

test("a busy night, word for word", () => {
  assert.deepEqual(lines(busyNight()), [
    "02:04 First day. Nobody is here to ask, so I read the README.",
    "02:06 beacon does not start, and I did exactly what the README says.",
    "02:11 The first fix is ready: beacon. New hires who had never seen it got through.",
    "02:15 job-finder works, so I ask for something to do: one small problem from SonarQube's list.",
    "03:22 Somebody pulls my plug (`kill -9`). I come back and go on with beacon in the middle: 3 steps are done, and stay done.",
    "04:50 And again. I come back, and nothing is lost.",
    "08:34 End of my shift. Tomorrow is my first day again.",
  ]);
});

test("the first failure is one of the project, not of the README, the network or the crew", () => {
  const n = nightOnDisk();
  n.event(1, "RESULT", "a", "fail: no-setup-steps on node:22-slim");
  n.event(2, "RESULT", "b", "fail: network on python:3.14-slim");
  n.event(3, "RESULT", "c", "fail: crew-error on python:3.14-slim");
  n.event(4, "RESULT", "d", "fail: tests-fail on python:3.14-slim");
  n.event(5, "RESULT", "e", "fail: tests-fail on python:3.14-slim");
  assert.deepEqual(lines(n), ["02:04 d does not start, and I did exactly what the README says."]);
});

test("three kills at most, one finished step, and a night that never came back", () => {
  const n = nightOnDisk();
  n.event(0, "START", null, "started");
  for (const min of [10, 20, 30, 40]) n.event(min, "CHAOS", null, "planned kill -9");
  n.event(21, "RESTART", null, "shift process ended (exit 137); supervisor restarts it in 10 s");
  const kills = lines(n).slice(1);
  assert.deepEqual(kills, ["02:10 Somebody pulls my plug (`kill -9`).", "02:20 And again.", "02:30 And again."]);
  const m = nightOnDisk();
  m.event(10, "CHAOS", null, "planned kill -9");
  m.event(11, "RESTART", null, "picked up night-20261223-0204: 1 repos");
  m.event(11, "RESUME", "app", 'continued x after "clone"; skipped 1 finished step(s): clone');
  m.event(20, "CHAOS", null, "planned kill -9");
  m.event(21, "RESTART", null, "picked up night-20261223-0204: 1 repos");
  m.event(21, "RESUME", "app", 'continued y after "start"; skipped 0 finished step(s): none');
  assert.deepEqual(lines(m), ["02:10 Somebody pulls my plug (`kill -9`). I come back and go on with app in the middle: 1 step is done, and stays done.", "02:20 And again. I come back, and nothing is lost."]);
});

test("the internet goes and comes back", () => {
  const n = nightOnDisk();
  n.event(10, "ERROR", "a", AWAY);
  n.event(30, "WAIT", null, "no internet: no checks until it is back");
  n.event(50, "WAIT", null, "the internet is back after 20 min");
  n.event(70, "WAIT", null, "no internet: no checks until it is back");
  assert.deepEqual(lines(n), ["02:30 The internet is gone. No project is to blame for that.", "02:50 The internet is back, and so am I."]);
});

test("a night log from before the crew could wait: many clones that failed mean the same, one does not", () => {
  const n = nightOnDisk();
  n.event(10, "ERROR", "a", "The check itself failed: no space left on device");
  n.event(20, "ERROR", "a", AWAY);
  assert.deepEqual(lines(n), []);
  n.event(25, "ERROR", "b", AWAY);
  assert.deepEqual(lines(n), ["02:20 The internet is gone. No project is to blame for that."]);
});

test("which errors mean that GitHub was out of reach", () => {
  for (const yes of [AWAY, "git clone failed: timeout", "git clone failed: Connection timed out", "git clone failed: Could not resolve host: github.com"]) assert.equal(unreachable(yes), true, yes);
  for (const no of ["git clone failed: Repository not found", "pip timed out", "no space left on device"]) assert.equal(unreachable(no), false, no);
});
