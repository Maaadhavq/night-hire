// What a new hire does with a README, and the Mentor's one answer line.
import test from "node:test";
import assert from "node:assert/strict";
import { ENV_EXAMPLES, langOf, planScript, planSteps, README_NAMES } from "../src/plan.js";
import { askMentor, mentorAnswer } from "../src/mentor.js";

const plan = (files: string[], lang?: "python" | "node", readme = "# App\n\nAn app.\n") => planSteps(readme, files, lang).steps.map((s) => `${s.n}. ${s.command} (${s.source}, ${s.kind})`);

test("the README's own commands come first; the obvious install only when it gives none", () => {
  assert.equal(plan(["requirements.txt"], "python", "# App\n\n```bash\npip install flask\npython app.py\n```\n").some((s) => s.includes("inferred")), false);
  assert.deepEqual(plan(["requirements.txt", "package.json"], "python"), ["1. pip install -r requirements.txt (inferred, setup)"]);
  assert.deepEqual(plan(["package.json"], "node"), ["1. npm install (inferred, setup)"]);
  assert.deepEqual(plan(["requirements.txt", "package.json"]), ["1. pip install -r requirements.txt (inferred, setup)"], "without a language Python comes first");
  assert.deepEqual([plan(["requirements.txt"], "node"), plan(["package.json"], "python"), plan(["index.html"])], [[], [], []]);
});

test("a guessed install is still a README that says nothing", () => {
  const p = planSteps("# App\n\nAn app.\n", ["requirements.txt"], "python");
  assert.deepEqual(p.findings.map((f) => f.kind), ["no-setup-steps"], "said once, by the reader");
  assert.deepEqual(planSteps("# App\n\n```bash\nnpm install\nnpm start\n```\n", ["package.json"], "node").findings, []);
  assert.match(planScript(p), /pip install -r requirements\.txt/);
});

test("tools the README tells the reader to have are installed first", () => {
  const p = planSteps("# App\n\nYou need [uv](https://docs.astral.sh/uv/).\n\n```bash\nuv sync\n```\n", ["pyproject.toml"], "python");
  assert.deepEqual(p.prereqs, ["pip install -q uv"]);
  const script = planScript(p);
  assert.ok(script.includes("pip install -q uv") && script.indexOf("pip install -q uv") < script.indexOf("uv sync"));
});

test("names and languages", () => {
  assert.equal(README_NAMES[0], "README.md");
  assert.equal(ENV_EXAMPLES[0], ".env.example");
  assert.deepEqual([langOf("docker.io/library/node:22-slim"), langOf("docker.io/library/python:3.12-slim")], ["node", "python"]);
});

test("the Mentor's answer line, without its thinking out loud", () => {
  const line = "cause: the lock file is old; fix: code";
  for (const raw of [line, `<thought>* hm\ncause: x; fix: doc</thought>\n**${line}**\n`, `Let me see.\n\`${line}\``, `  * ${line}`.replace("  * ", "**")]) assert.equal(mentorAnswer(raw), line, raw);
  assert.equal(mentorAnswer("CAUSE: no disk; FIX: infra"), "CAUSE: no disk; FIX: infra");
  assert.equal(mentorAnswer("**cause: `uv` is missing; fix: doc**"), "cause: `uv` is missing; fix: doc", "only the ends are cleaned");
  for (const raw of ["", "I think it is the network.", "cause: x; fix: maybe", "<thought>cause: x; fix: doc"]) assert.equal(mentorAnswer(raw), null, raw);
  assert.equal(mentorAnswer(`cause: ${"x".repeat(300)}; fix: doc`)?.length, 200);
});

test("a model that is down, or says something else, never stops the night", async () => {
  process.env.NIGHT_HIRE_MODEL = "echo";
  assert.equal(await askMentor("app", "boom"), null);
  // The model "echo" says what it was asked: the end of the log reaches it, and nothing before the last 3000 characters.
  assert.equal(await askMentor("app", `cause: too long ago; fix: doc\n${"x".repeat(3000)}`), null);
  assert.equal(await askMentor("app", `${"x".repeat(5000)}\ncause: the disk is full; fix: infra`), "cause: the disk is full; fix: infra");
});
