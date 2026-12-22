// Seen on employee-management-api on Python 3.14 (22 Dec): no ready-made pydantic-core build, so pip downloaded the
// source and its build tool started fetching a Rust toolchain; the step ran out of time mid-build with no error line.
import test from "node:test";
import assert from "node:assert/strict";
import { diagnose } from "../src/diagnose.js";
import { failingPackage } from "../src/pypi.js";

const hang = [
  "Collecting pydantic-core==2.27.2 (from pydantic==2.10.4->-r requirements.txt (line 4))",
  "  Downloading pydantic_core-2.27.2.tar.gz (413 kB)",
  "  Installing build dependencies: started",
  "  Installing build dependencies: finished with status 'done'",
  "  Preparing metadata (pyproject.toml): started",
  "  Preparing metadata (pyproject.toml): still running...",
  "  Preparing metadata (pyproject.toml): still running...",
].join("\n");

test("a source build still running when time ran out is a missing ready-made build, and the Fixer may act on it", () => {
  const d = diagnose({ repo: "r", step: "1", stdoutTail: hang, stderrTail: "", findings: [] });
  assert.equal(d.cause, "no-wheel-for-python");
  assert.equal(d.confident, true);
  assert.equal(d.fixKind, "code");
});

test("a slow build that finished does not count as a hang", () => {
  const d = diagnose({ repo: "r", step: "2", stdoutTail: `${hang}\n  Preparing metadata (pyproject.toml): finished with status 'done'\nSuccessfully installed pydantic-core-2.27.2`, stderrTail: "", findings: [] });
  assert.notEqual(d.cause, "no-wheel-for-python");
});

test("the package being compiled is read from the last source download", () => {
  assert.equal(failingPackage(hang), "pydantic_core");
  assert.equal(failingPackage("  Downloading psycopg2-binary-2.9.10.tar.gz (385 kB)\n  Preparing metadata (pyproject.toml): still running..."), "psycopg2-binary");
});

test("a step cut off mid-download is a slow network, not the repo's fault", () => {
  const d = diagnose({ repo: "r", step: "1", stdoutTail: "Downloading sqlalchemy-2.1.10-cp312-cp312-manylinux2014_x86_64.whl (4.8 MB)\n   ━━━━━━━━━━━━━━━━━━━━ 1.2/4.8 MB 16.1 kB/s eta 0:03:41", stderrTail: "", findings: [] });
  assert.equal(d.cause, "network");
  assert.equal(d.fixKind, "infra");
});
