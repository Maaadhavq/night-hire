// Error output of real failures from 22 Dec. What the README looks like never decides the cause; the error does.
import test from "node:test";
import assert from "node:assert/strict";
import { diagnose, noInstructions } from "../src/diagnose.js";

const why = (stdoutTail: string, stderrTail = "") => diagnose({ repo: "r", step: "3", stdoutTail, stderrTail });

test("a missing system library is named (PAD)", () => {
  const d = why("ImportError while loading conftest\nE   OSError: libgomp.so.1: cannot open shared object file: No such file or directory\n1 error in 2.1s");
  assert.equal(d.cause, "missing-system-library");
  assert.equal(d.fixKind, "doc");
  assert.match(d.summary, /libgomp\.so\.1/);
});

test("a missing module is named, even inside a test run (sensor-data-pipeline)", () => {
  const d = why("ERROR tests/test_sensors.py - ModuleNotFoundError: No module named 'psycopg'\n=========== 3 errors in 1.20s ===========");
  assert.equal(d.cause, "module-not-found");
  assert.match(d.summary, /`psycopg`/);
});

test("failing tests are their own cause, with or without pytest's = signs (beacon)", () => {
  assert.equal(why("35 failed, 158 passed, 21 errors in 60.33s (0:01:00)").cause, "tests-fail");
  assert.match(why("====== 2 failed, 5 passed in 3.10s ======").summary, /2 failed, 5 passed/);
  assert.equal(why("====== 7 passed in 3.10s ======\nboom").cause, "unknown");
});

test("our own misreading of a README is our mistake, not the repo's", () => {
  const d = why("", "bash: -c: line 12: syntax error near unexpected token `>'");
  assert.equal(d.cause, "unreadable-command");
  assert.equal(d.fixKind, "infra");
});

test("a command nobody told the reader to install, or that no step creates", () => {
  assert.match(why("", "timeout: failed to run command ‘uv’: No such file or directory").summary, /`uv`, which a clean machine doesn't have/);
  assert.match(why("", "bash: line 9: .venv/bin/python: No such file or directory\ntimeout: failed to run command '.venv/bin/python': No such file or directory").summary, /no earlier step creates it/);
  assert.equal(why("", "sh: 1: vite: not found").cause, "command-not-found");
  assert.equal(why("GET / 404 page: not found").cause, "unknown");
});

test("a database that isn't there, a key that isn't set, an app that never answers", () => {
  assert.equal(why("", 'psycopg2.OperationalError: connection to server at "localhost" (127.0.0.1), port 5432 failed: Connection refused').cause, "needs-database");
  assert.equal(why("KeyError: 'GROQ_API_KEY'").cause, "needs-secret");
  assert.equal(why("KeyError: 'price'").cause, "unknown", "an ordinary KeyError is not a missing key");
  assert.equal(why("::step 3:: the app never started listening (waited 90 s)").cause, "port-never-opened");
});

test("pip's 'no matching distribution' after a dropped connection is the network", () => {
  const d = why("", "WARNING: Retrying after connection broken by 'NewConnectionError'\nERROR: Could not find a version that satisfies the requirement fastapi==0.115.6 (from versions: none)\nERROR: No matching distribution found for fastapi==0.115.6");
  assert.equal(d.cause, "network");
  assert.equal(why("", "ERROR: No matching distribution found for torch==1.0").cause, "no-wheel-for-python");
});

test("a README that says nothing is a failure to explain, not a pass", () => {
  assert.equal(noInstructions("r", true).cause, "no-setup-steps");
  assert.match(noInstructions("r", false).summary, /no README/);
  assert.equal(noInstructions("r", true).fingerprint, noInstructions("r", false).fingerprint);
});

test("the most frequent error in the whole output explains failing tests (mandate-retry-sequencer, beacon)", () => {
  const tail = "ERROR backend/tests/test_trace.py::test_hour_clock\n17 failed, 166 passed, 31 errors in 10.04s";
  const lib = diagnose({ repo: "r", step: "5", stdoutTail: tail, stderrTail: "", errors: "OSError: libgomp.so.1: cannot open shared object file: No such file or directory (45 times)\nKeyError: 'x'" });
  assert.equal(lib.cause, "missing-system-library");
  const arrow = diagnose({ repo: "r", step: "4", stdoutTail: tail, stderrTail: "", errors: "pyarrow.lib.ArrowNotImplementedError: Unsupported cast from string to null (40 times)" });
  assert.equal(arrow.cause, "tests-fail");
  assert.match(arrow.summary, /most frequent error: pyarrow\.lib\.ArrowNotImplementedError/);
  const again = diagnose({ repo: "r", step: "5", stdoutTail: tail, stderrTail: "", errors: "OSError: libgomp.so.1: cannot open shared object file: No such file or directory (44 times)" });
  assert.equal(again.fingerprint, lib.fingerprint, "the same failure keeps its id when a count changes");
});
