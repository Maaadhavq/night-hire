import test from "node:test";
import assert from "node:assert/strict";
import { parsePins, hasWheelFor, failingPackage, findWheelFix, describeWheelFix } from "../src/pypi.js";

test("pins are read from requirements, extras included, ranges ignored", () => {
  const pins = parsePins("fastapi==0.115.6\npydantic[email]==2.10.4\nsqlalchemy>=2.0.0\n# note\nbcrypt == 4.0.1 ; python_version>'3'\n");
  assert.equal(pins.get("pydantic")?.version, "2.10.4");
  assert.equal(pins.get("bcrypt")?.version, "4.0.1");
  assert.equal(pins.has("sqlalchemy"), false);
});

test("a wheel counts only if it installs on that Python on Linux x86_64 without compiling", () => {
  assert.equal(hasWheelFor(["pydantic_core-2.41.1-cp314-cp314-manylinux_2_17_x86_64.manylinux2014_x86_64.whl"], "3.14"), true);
  assert.equal(hasWheelFor(["pydantic_core-2.27.2-cp313-cp313-manylinux_2_17_x86_64.manylinux2014_x86_64.whl"], "3.14"), false);
  assert.equal(hasWheelFor(["x-1.0-cp314-cp314t-manylinux_2_17_x86_64.whl"], "3.14"), false, "free-threaded build only");
  assert.equal(hasWheelFor(["bcrypt-4.0.1-cp36-abi3-manylinux_2_28_x86_64.whl"], "3.14"), true);
  assert.equal(hasWheelFor(["requests-2.32.3-py3-none-any.whl"], "3.14"), true);
  assert.equal(hasWheelFor(["x-1.0-cp314-cp314-win_amd64.whl", "x-1.0.tar.gz"], "3.14"), false);
});

test("the failing package is read from pip's error output", () => {
  assert.equal(failingPackage("× Failed to build installable wheels for some pyproject.toml based projects\n╰─> pydantic-core"), "pydantic-core");
  assert.equal(failingPackage("ERROR: Failed building wheel for psycopg2-binary"), "psycopg2-binary");
  assert.equal(failingPackage("all good"), null);
});

test("when a pinned package pins the failing one exactly, the fix raises the pinned package", async () => {
  const data: Record<string, any> = {
    "https://pypi.org/pypi/fastapi/0.115.6/json": { requires_dist: ["starlette<0.42"], files: [] },
    "https://pypi.org/pypi/pydantic/2.10.4/json": { requires_dist: ["pydantic-core==2.27.2", "email-validator>=2; extra == \"email\""], files: [] },
    "https://pypi.org/pypi/pydantic/json": { releases: ["2.10.4", "2.10.5", "2.11.0", "2.12.0", "2.12.0b1"] },
    "https://pypi.org/pypi/pydantic/2.10.5/json": { requires_dist: ["pydantic-core==2.27.2"], files: [] },
    "https://pypi.org/pypi/pydantic/2.11.0/json": { requires_dist: ["pydantic-core==2.33.0"], files: [] },
    "https://pypi.org/pypi/pydantic/2.12.0/json": { requires_dist: ["pydantic-core==2.41.1"], files: [] },
    "https://pypi.org/pypi/pydantic-core/2.27.2/json": { files: ["pydantic_core-2.27.2-cp313-cp313-manylinux_2_17_x86_64.whl"] },
    "https://pypi.org/pypi/pydantic-core/2.33.0/json": { files: ["pydantic_core-2.33.0-cp313-cp313-manylinux_2_17_x86_64.whl"] },
    "https://pypi.org/pypi/pydantic-core/2.41.1/json": { files: ["pydantic_core-2.41.1-cp314-cp314-manylinux_2_17_x86_64.whl"] },
  };
  const fix = await findWheelFix("pydantic-core", "fastapi==0.115.6\npydantic==2.10.4\n", "3.14", async (u) => data[u] ?? null);
  assert.deepEqual(fix, { pkg: "pydantic", from: "2.10.4", to: "2.12.0", via: { dep: "pydantic-core", version: "2.41.1" } });
  assert.match(describeWheelFix(fix!, "3.14"), /pydantic 2\.12\.0 is the oldest release after 2\.10\.4 whose pydantic-core \(2\.41\.1\)/);
});
