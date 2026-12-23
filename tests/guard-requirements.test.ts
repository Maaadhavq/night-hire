// Tirion's rejected fix for beacon on 22 Dec: it loosened an exact pin to an older floor and rewrote the comment that
// explained the pin. The guard now sends such a change back.
import test from "node:test";
import assert from "node:assert/strict";
import { checkFix } from "../src/guard.js";

const rules = (before: string, after: string) =>
  checkFix({ diff: "", readmeBefore: "", readmeAfter: "", requirementsBefore: before, requirementsAfter: after }).violations.map((v) => `${v.rule}${v.soft ? "?" : ""}`);

test("an exact pin stays exact and never moves down", () => {
  assert.deepEqual(rules("pyarrow==23.0.1\n", "pyarrow>=18.0.0\n"), ["floor-lowered?", "pin-loosened?"]);
  assert.deepEqual(rules("pydantic==2.10.4\n", "pydantic>=2.12.0\n"), ["pin-loosened?"]);
  assert.deepEqual(rules("uvicorn[standard]==0.34.0\n", "uvicorn[standard]==0.33.0\n"), ["floor-lowered?"]);
  assert.deepEqual(rules("pydantic==2.10.4\nfastapi==0.115.6\n", "pydantic==2.12.0\nfastapi==0.115.6\n"), []);
  assert.deepEqual(rules("pandas>=2.0.0\n", "pandas>=2.0.0,<3\n"), []);
});

test("comments that explain a pin are kept", () => {
  const before = "# Smart App Control blocks newer builds\npyarrow==23.0.1  # trusted locally\n";
  assert.deepEqual(rules(before, before), []);
  assert.deepEqual(rules(before, "# Smart App Control blocks newer builds\npyarrow==23.0.1\n"), ["comment-changed?"]);
  assert.deepEqual(rules(before, `${before}# new note\n`), []);
});

test("a removed package is still a cheat, not carelessness", () => {
  assert.deepEqual(rules("requests==2.31.0\npydantic==2.10.4\n", "requests==2.31.0\n"), ["dependency-removed"]);
});
