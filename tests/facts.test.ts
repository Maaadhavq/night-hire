// What the crew looks up for Tirion, which has no network. PyPI is played, so nothing here touches the internet.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.NIGHT_HIRE_WORK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "nh-facts-"));
const { findWheelFix, describeWheelFix, newestMajors, releaseChoice, failingPackage } = await import("../src/pypi.js");
const { factsFor } = await import("../src/facts.js");

const PYPI = "https://pypi.org/pypi/";
const wheel = (name: string, v: string, cp: string) => ({ requires_dist: [], files: [`${name}-${v}-${cp}-${cp}-manylinux_2_17_x86_64.manylinux2014_x86_64.whl`] });
const play = (pages: Record<string, any>) => async (url: string) => pages[url.replace(PYPI, "").replace("/json", "")] ?? null;

test("a package that is pinned itself: the oldest newer release with a ready-made build", async () => {
  const get = play({ psycopg2_binary: null, "psycopg2-binary": { releases: ["2.9.9", "2.9.10", "2.9.11", "2.9.12rc1", "3.0"] }, "psycopg2-binary/2.9.10": wheel("psycopg2_binary", "2.9.10", "cp313"), "psycopg2-binary/2.9.11": wheel("psycopg2_binary", "2.9.11", "cp314"), "psycopg2-binary/3.0": wheel("psycopg2_binary", "3.0", "cp314") });
  const fix = await findWheelFix("psycopg2_binary", "psycopg2-binary==2.9.9\n", "3.14", get);
  assert.deepEqual(fix, { pkg: "psycopg2-binary", from: "2.9.9", to: "2.9.11" });
  assert.equal(describeWheelFix(fix!, "3.14"), "psycopg2-binary 2.9.11 is the oldest release after 2.9.9 with a ready-made build for Python 3.14 on Linux x86_64");
  assert.equal(await findWheelFix("psycopg2-binary", "psycopg2-binary==2.9.9\n", "3.14", async () => null), null, "PyPI does not answer");
  assert.equal(await findWheelFix("lxml", "psycopg2-binary==2.9.9\n", "3.14", get), null, "nothing here pins it");
});

test("open requirements that install a new major version today", async () => {
  const get = play({ pandas: { releases: ["2.0.0", "2.3.3", "3.1.2", "4.0.0b1"] }, numpy: { releases: ["2.1.0", "2.4.0"] }, pyarrow: { releases: ["23.0.1", "26.0.0"] } });
  assert.deepEqual(await newestMajors("pandas>=2.0.0  # tables\nnumpy>=2.1\npyarrow==23.0.1\nrich\npandas[excel]>=3\n", get), ["pandas (asks for >=2.0.0, installs 3.1.2)"]);
});

test("a limit is only suggested for a requirement without one", async () => {
  const get = play({ rich: { releases: ["13.9.0", "14.0.0", "14.1.0"] }, "rich/13.9.0": { files: ["rich-13.9.0-py3-none-any.whl"] } });
  assert.equal(await releaseChoice("rich", "rich\n", "3.14", get), "the error comes from `rich`, which has no upper limit and installs 14.1.0 today; its release series are 13.9, 14.0, 14.1, and 13.9 is the oldest with a ready-made build for Python 3.14, so an upper limit has to allow 13.9");
  assert.equal(await releaseChoice("rich", "rich==14.0.0\n", "3.14", get), null);
  assert.equal(await releaseChoice("rich", "rich>=14,<15\n", "3.14", get), null);
});

test("a build that never finished: the last source archive pip downloaded", () => {
  assert.equal(failingPackage("  Downloading rich-14.0.0-py3-none-any.whl\n  Downloading pydantic_core-2.27.2.tar.gz (413 kB)\n  Preparing metadata (pyproject.toml): still running..."), "pydantic_core");
  assert.equal(failingPackage("Downloading scikit-learn-1.3.0.tar.gz"), "scikit-learn");
});

test("facts about imports, system libraries, builds and new major versions", async () => {
  const ask = (cause: string, output: string, over: object = {}, ops: object = {}) => factsFor({ cause, output, requirements: "", py: "3.14", ...over }, ops);
  assert.deepEqual(await ask("missing-system-library", "OSError: libgomp.so.1: cannot open shared object file"), ["`libgomp.so.1` is in the Debian and Ubuntu package `libgomp1`"]);
  assert.deepEqual(await ask("missing-system-library", "fatal error: Python.h: No such file"), ["`Python.h` is in the Debian and Ubuntu package `python3-dev`"]);
  assert.deepEqual(await ask("missing-system-library", "OSError: libzork.so.9: cannot open shared object file"), []);
  assert.deepEqual(await ask("module-not-found", "No module named 'sklearn.svm'"), ["the import `sklearn` comes from the PyPI package `scikit-learn`"]);
  const pg = await ask("module-not-found", "ModuleNotFoundError: No module named 'psycopg'", { requirements: "psycopg2-binary==2.9.11\nSQLAlchemy>=2.0\n" });
  assert.equal(pg[0], "the import `psycopg` comes from the PyPI package `psycopg[binary]`");
  assert.match(pg[1], /^since SQLAlchemy 2\.1 .*psycopg \(version 3\), not psycopg2/);
  const built = await ask("no-wheel-for-python", "╰─> pydantic-core", { requirements: "pydantic==2.10.4\n" }, { wheelFix: async () => ({ pkg: "pydantic", from: "2.10.4", to: "2.12.0", via: { dep: "pydantic-core", version: "2.41.1" } }) });
  assert.deepEqual(built, ["pydantic 2.12.0 is the oldest release after 2.10.4 whose pydantic-core (2.41.1) has a ready-made build for Python 3.14 on Linux x86_64"]);
  assert.deepEqual(await ask("no-wheel-for-python", "╰─> pydantic-core", { requirements: "" }, { wheelFix: async () => { throw new Error("must not be asked"); } }), []);
  const major = await ask("unknown", "boom", { requirements: "pandas>=2\n" }, { majors: async () => ["pandas (asks for >=2, installs 3.1.2)"] });
  assert.deepEqual(major, ["these requirements have no upper limit and now install a newer major version than the project was written for: pandas (asks for >=2, installs 3.1.2)"]);
  assert.deepEqual(await ask("needs-secret", "KeyError: 'API_KEY'"), []);
});

test("PyPI is asked once a night for each page, politely, without saying who we are; no answer is not remembered", async () => {
  const asked: { url: string; agent: string }[] = [], real = globalThis.fetch;
  let up = false;
  globalThis.fetch = (async (url: any, o: any) => {
    asked.push({ url: String(url), agent: new Headers(o?.headers).get("user-agent") ?? "" });
    if (!up) throw new Error("offline");
    return new Response(JSON.stringify({ info: { requires_dist: null }, releases: { "2.0.0": [], "3.1.2": [] }, urls: [] }));
  }) as typeof fetch;
  try {
    assert.deepEqual(await newestMajors("pandas>=2.0.0\n"), []);
    up = true;
    assert.equal((await newestMajors("pandas>=2.0.0\n")).length, 1);
    assert.equal((await newestMajors("pandas>=2.0.0\n")).length, 1);
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(asked, [{ url: `${PYPI}pandas/json`, agent: "night-hire" }, { url: `${PYPI}pandas/json`, agent: "night-hire" }]);
});
