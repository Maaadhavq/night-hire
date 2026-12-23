// What a change is called in a commit or a pull request title.
import test from "node:test";
import assert from "node:assert/strict";
import { describeChange } from "../src/fix/change.js";

const diff = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${lines.join("\n")}\n`;

test("a change in a few words", () => {
  assert.equal(describeChange(diff("requirements.txt", "-pydantic==2.10.4", "+pydantic==2.12.0")), "raise pydantic from 2.10.4 to 2.12.0");
  assert.equal(describeChange(diff("requirements.txt", "-pandas>=2.0.0", "+pandas>=2.0.0,<3")), "change pandas to `pandas>=2.0.0,<3`");
  assert.equal(describeChange(diff("requirements.txt", " fastapi==0.115.6", "+psycopg[binary]  # for SQLAlchemy 2.1")), "add psycopg[binary]");
  assert.equal(describeChange(diff("README.md", "+```bash", "+sudo apt-get install -y libgomp1", "+```")), "README: add `sudo apt-get install -y libgomp1`");
  assert.equal(describeChange(diff("README.md", "-Run it.", "+Run it like this:")), "README: make the setup steps clearer");
  assert.equal(describeChange(diff("README.md", "new file mode 100644", "+# App").replace("--- a/README.md\n", "")), "add a README with setup steps");
  assert.equal(describeChange(diff("app.py", "-a", "+b")), "change app.py");
  assert.equal(describeChange(diff("requirements.txt", "+numpy>=2.1.0") + diff("README.md", "+pip install x")), "add numpy>=2.1.0", "requirements say more than the README");
});

test("a deleted file is named too", () => {
  assert.equal(describeChange(diff("app.py", "-a", "+b") + diff("old.py", "deleted file mode 100644", "-x").replace("+++ b/old.py", "+++ /dev/null")), "change app.py, old.py");
});

test("a package that is in two files, or twice in one, is named once", () => {
  const twice = diff("requirements.txt", "-numpy>=1.26", "+numpy>=2.1.0") + diff("requirements-dev.txt", "-numpy>=1.26", "+numpy>=2.1.0");
  assert.equal(describeChange(twice), "change numpy to `numpy>=2.1.0`");
});

test("the title never gets long", () => {
  const many = Array.from({ length: 9 }, (_, i) => `+a-rather-long-package-name-${i}==1.0.0`);
  const title = describeChange(diff("requirements.txt", ...many));
  assert.equal(title, "add a-rather-long-package-name-0==1.0.0, add a-rather-long-package-name-1==1.0.0", "whole parts only");
  const one = describeChange(diff("requirements.txt", `+${"x".repeat(200)}==1`));
  assert.ok(one.startsWith("add xxx") && one.length <= 110, "a single long part is cut, not left out");
});
