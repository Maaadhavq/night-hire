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

test("a missing package that another requirements file lists is pointed out once, with the line that brings them all (PAD)", async () => {
  const { factsFor } = await import("../src/facts.js");
  const files = {
    "requirements.txt": "pandas>=2.0\n",
    "requirements-dev.txt": "-r requirements.txt\npytest>=7.4\n",
    "requirements-app.txt": "-r requirements.txt\nstreamlit>=1.30\nbeautifulsoup4>=4.12\nPyYAML>=6.0\n",
  };
  const ask = (output: string, installed: string[]) => factsFor({ cause: "module-not-found", output, requirements: files["requirements.txt"], files, installed });
  const dev = await ask("E   ModuleNotFoundError: No module named 'yaml'", ["requirements-dev.txt"]);
  assert.match(dev.join("; "), /`PyYAML`; `requirements-app\.txt` already lists it.*`-r requirements-app\.txt` in `requirements-dev\.txt`/);
  // The app's file includes requirements.txt itself: the opposite line would be a circle.
  assert.deepEqual(await ask("ModuleNotFoundError: No module named 'yaml'", ["requirements.txt"]), ["the import `yaml` comes from the PyPI package `PyYAML`"]);
  assert.deepEqual(await ask("ModuleNotFoundError: No module named 'torch'", ["requirements-dev.txt"]), []);
});

test("an error that names a package gives Tirion the releases to choose from (PAD: scikit-learn 1.9 dropped cv='prefit')", async () => {
  const { factsFor } = await import("../src/facts.js");
  const { releaseChoice } = await import("../src/pypi.js");
  const wheel = (v: string, cp: string) => ({ files: [`scikit_learn-${v}-${cp}-${cp}-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl`] });
  const pypi: Record<string, any> = {
    "https://pypi.org/pypi/scikit-learn/json": { releases: ["1.2.2", "1.3.0", "1.6.1", "1.7.0", "1.7.2", "1.8.0", "1.9.0", "1.10.0rc1"] },
    "https://pypi.org/pypi/scikit-learn/1.3.0/json": wheel("1.3.0", "cp312"),
    "https://pypi.org/pypi/scikit-learn/1.6.1/json": wheel("1.6.1", "cp313"),
    "https://pypi.org/pypi/scikit-learn/1.7.2/json": wheel("1.7.2", "cp314"),
  };
  const choice = (pkg: string, req: string, py: string) => releaseChoice(pkg, req, py, async (url) => pypi[url] ?? null);
  const output = "sklearn.utils._param_validation.InvalidParameterError: The 'cv' parameter of CalibratedClassifierCV must be an int (10 times)";
  const facts = await factsFor({ cause: "tests-fail", output, requirements: "pandas>=2.0\nscikit-learn>=1.3\n", py: "3.14" }, { choice, majors: async () => ["pandas"] });
  assert.equal(facts.length, 1, "not the other open requirements, which are fine");
  assert.match(facts[0], /`scikit-learn`.*installs 1\.9\.0 today.*1\.3, 1\.6, 1\.7, 1\.8, 1\.9, and 1\.7 is the oldest .* has to allow 1\.7/);
  // A package that is pinned on purpose (beacon's pyarrow) isn't the one to move: the loose ones are.
  const beacon = await factsFor({ cause: "tests-fail", output: "pyarrow.lib.ArrowNotImplementedError: Unsupported cast", requirements: "pandas>=2.0.0\npyarrow==23.0.1\n", py: "3.14" }, { choice, majors: async () => ["pandas (asks for >=2.0.0, installs 3.1.2)"] });
  assert.match(beacon[0], /newer major version.*pandas/);
});
