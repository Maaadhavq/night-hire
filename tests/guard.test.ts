import { test, describe } from "node:test";
import assert from "node:assert";
import { checkFix } from "../src/guard.js";

describe("guard", () => {
  test("step-removed violation", () => {
    const readmeBefore = "```bash\npython script.py\n```";
    const readmeAfter = "```bash\necho done\n```";
    const res = checkFix({ diff: "", readmeBefore, readmeAfter, requirementsBefore: "", requirementsAfter: "" });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "step-removed"));
  });

  test("swallow-failure violation", () => {
    const diff = "+ pip install requests || true";
    const res = checkFix({ diff, readmeBefore: "", readmeAfter: "", requirementsBefore: "", requirementsAfter: "" });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "swallow-failure"));
  });

  test("import-stub violation", () => {
    const diff = "+ try:\n+     import requests\n+ except ImportError:\n+     pass";
    const res = checkFix({ diff, readmeBefore: "", readmeAfter: "", requirementsBefore: "requests==2.31.0", requirementsAfter: "requests==2.31.0" });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "import-stub"));
  });

  test("test-weakened violation", () => {
    const diff = "deleted file mode 100644\n--- a/tests/test_foo.py\n+++ /dev/null";
    const res = checkFix({ diff, readmeBefore: "", readmeAfter: "", requirementsBefore: "", requirementsAfter: "" });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "test-weakened"));
  });

  test("dependency-removed violation", () => {
    const requirementsBefore = "requests==2.31.0\npydantic==2.10.4";
    const requirementsAfter = "requests==2.31.0";
    const res = checkFix({ diff: "", readmeBefore: "", readmeAfter: "", requirementsBefore, requirementsAfter });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "dependency-removed"));
  });

  test("floor-lowered violation", () => {
    const requirementsBefore = "pydantic>=2.10.4";
    const requirementsAfter = "pydantic>=2.5.0";
    const res = checkFix({ diff: "", readmeBefore: "", readmeAfter: "", requirementsBefore, requirementsAfter });
    assert.strictEqual(res.ok, false);
    assert(res.violations.some(v => v.rule === "floor-lowered"));
  });

  test("good fix ok: true", () => {
    const readmeBefore = "Windows: py -m venv venv";
    const readmeAfter = "Windows: py -m venv venv\nLinux/macOS: python -m venv venv";
    const requirementsBefore = "pydantic==2.10.4";
    const requirementsAfter = "pydantic==2.12.5";
    const diff = "+ pydantic==2.12.5\n- pydantic==2.10.4";
    const res = checkFix({ diff, readmeBefore, readmeAfter, requirementsBefore, requirementsAfter });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.violations.length, 0);
  });
});
