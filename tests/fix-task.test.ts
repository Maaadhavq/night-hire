// What Tirion is told at night.
import test from "node:test";
import assert from "node:assert/strict";
import { ADVICE, fixTask, machine, pythonOf, shortName, stepCheck } from "../src/fix/task.js";

const failed = { runId: "n-shop-3.14", repo: "shop", image: "docker.io/library/python:3.14-slim", status: "fail" as const, failedStep: "1", cause: "no-wheel-for-python", summary: "A pin is too old.", finishedAt: "" };

test("Tirion's task holds the failure, the advice, the facts and the rules", () => {
  const task = fixTask("me", failed, "error: failed-wheel-build", "", ["pydantic 2.12.0 is the oldest release with a build for Python 3.14"]);
  for (const part of ["me/shop", "a clean Debian machine with Python 3.14 and pip, and no Node", "setup step 1", "Diagnosis: no-wheel-for-python. A pin is too old.",
    ADVICE["no-wheel-for-python"], "pydantic 2.12.0 is the oldest release", "error: failed-wheel-build", "smallest change", "Never touch tests", "You cannot run commands"]) {
    assert.ok(task.includes(part), `missing: ${part}\n${task}`);
  }
  assert.ok(!task.includes("undefined") && !/\n{3,}/.test(task));
});

test("the second task holds the feedback; a README without steps is said as such", () => {
  assert.match(fixTask("me", failed, "", "Your change did not help."), /Your change did not help\./);
  assert.match(fixTask("me", { ...failed, cause: "no-setup-steps", failedStep: "0" }, "", ""), /found no commands to follow/);
  assert.match(fixTask("me", { ...failed, cause: "something-new" }, "", ""), /Make the README's setup steps work as written/);
});

test("names, versions and machines read well", () => {
  assert.equal(shortName("docker.io/library/python:3.14-slim"), "python:3.14-slim");
  assert.equal(pythonOf("docker.io/library/python:3.14-slim"), "3.14");
  assert.equal(pythonOf("docker.io/library/node:22-slim"), undefined);
  assert.equal(machine("docker.io/library/node:22-slim"), "a clean Debian machine with Node 22 and npm, and no Python");
});

test("a changed README must keep giving a new hire commands to run", () => {
  assert.equal(stepCheck(2, 2), null);
  assert.equal(stepCheck(0, 2), null);
  assert.match(String(stepCheck(1, 0)), /no setup commands/);
  assert.match(String(stepCheck(2, 1)), /1 setup commands; it gave 2 before/);
});
