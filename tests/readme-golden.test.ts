// 15 real READMEs and the exact plan the crew followed for each on the nights of 22 and 23 Dec. A change in the reader that
// changes one of these plans is either an improvement (then update plans.json and say why) or a bug.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { extractSetupScript } from "../src/readme/plan.js";
import { postgresFor, prerequisites } from "../src/readme/needs.js";

const dir = path.join(import.meta.dirname, "fixtures", "readmes");
const plans = JSON.parse(fs.readFileSync(path.join(dir, "plans.json"), "utf8"));

for (const [repo, want] of Object.entries<any>(plans)) {
  test(`the plan for ${repo}`, () => {
    const file = path.join(dir, `${repo}.md`);
    const readme = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n") : "";
    assert.equal(postgresFor(readme, want.envExample), want.database);
    for (const lang of ["python", "node"] as const) {
      const { steps, findings } = extractSetupScript(readme, lang);
      const lines = steps.map((s) => `${s.kind}${s.server ? ` server ${s.readyCheck?.port}` : ""}${s.source === "inferred" ? " inferred" : ""}: ${s.command}`);
      assert.deepEqual({ prereqs: prerequisites(readme, steps, lang), steps: lines, findings: findings.map((f) => f.kind).sort() }, want[lang], `${lang} container`);
    }
  });
}
