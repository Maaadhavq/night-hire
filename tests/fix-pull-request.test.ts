// The pull request: opened once, described by its last proof, never merged.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-pr-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, setFile, IMAGE } = await import("./helpers/world.js");
const { jobIn, commitTurn } = await import("./helpers/job.js");
const { loadRecord } = await import("../src/fix/records.js");
const { openPullRequest } = await import("../src/fix/pull-request.js");

const start = async (name: string, fp: string) => {
  const w = world(tmp, name, { "requirements.txt": "pydantic==2.10.4\n" });
  const job = await jobIn(w, fp);
  setFile(job.dir, "requirements.txt", "pydantic==2.12.0\n");
  await commitTurn(job, 1);
  job.state.proven = { sha: "x", proofs: ["- `python:3.14-slim`: passed, in 1 s"], provenOn: [IMAGE("3.14")], ms: 1000 };
  return { w, job };
};
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

test("the branch is pushed and one pull request opened, with the story in its description", async () => {
  const { w, job } = await start("opens", "f00000000001");
  assert.deepEqual(openPullRequest(job), { next: "go" });
  assert.equal(w.file(job.state.branch, "requirements.txt"), "pydantic==2.12.0\n", "pushed");
  const create = w.gh.find((a) => a[1] === "create")!;
  assert.equal(after(create, "--title"), "Night Hire: raise pydantic from 2.10.4 to 2.12.0");
  assert.deepEqual([after(create, "--head"), after(create, "--base"), after(create, "--repo")], [job.state.branch, "main", "o/opens"]);
  const body = after(create, "--body");
  for (const part of [/clean `python:3\.14-slim` container, setup stopped at step 1 \(`pip install -r requirements\.txt`\)/, /requirements\.txt \| 2 \+-/, /passed, in 1 s/, /cheat guard/i, /never merges/]) assert.match(body, part);
  assert.deepEqual(job.state.pr, { number: 7, url: "https://github.com/o/opens/pull/7" });
  assert.equal(loadRecord("f00000000001").status, "pr-open");
  assert.ok(w.events.some((e) => e.startsWith("PR opened https://github.com/o/opens/pull/7 for f00000000001: raise pydantic")), w.events.join("\n"));
  assert.ok(!w.gh.some((a) => a.includes("merge")));
});

test("a pull request that is already open is updated, never opened twice", async () => {
  const { w, job } = await start("again", "f00000000002");
  openPullRequest(job);
  job.state.redos = [{ sha: "y", by: "sonarqube", feedback: "", progress: false }];
  openPullRequest(job);
  assert.equal(w.gh.filter((a) => a[1] === "create").length, 1);
  const edit = w.gh.find((a) => a[1] === "edit")!;
  assert.ok(edit.includes("7"));
  assert.match(after(edit, "--body"), /SonarQube reported problems in an earlier version/);
  assert.ok(w.events.some((e) => /^PR updated /.test(e)));
});

test("a README that had no steps reads differently", async () => {
  const w = world(tmp, "nosteps", { "README.md": "# App\n" });
  const job = await jobIn(w, "f00000000003", { cause: "no-setup-steps", failedStep: "0", summary: "The README gives no commands." });
  setFile(job.dir, "README.md", "# App\n\n```bash\nnpm install\n```\n");
  await commitTurn(job, 1);
  openPullRequest(job);
  assert.match(after(w.gh.find((a) => a[1] === "create")!, "--body"), /there was nothing to follow\. The README gives no commands\./);
});

test("a dry run stops before GitHub", async () => {
  const { w, job } = await start("dry", "f00000000004");
  process.env.NIGHT_HIRE_DRY_RUN = "1";
  assert.deepEqual(openPullRequest(job), { next: "stop" });
  delete process.env.NIGHT_HIRE_DRY_RUN;
  assert.equal(w.gh.length, 0);
  assert.equal(w.file(job.state.branch, "requirements.txt"), "");
  assert.equal(loadRecord("f00000000004").status, "dry-run-verified");
});

test("a push or a pull request that fails stops the step, so it is tried again later", async () => {
  const { w, job } = await start("fails", "f00000000005");
  const sh = w.ops.sh;
  (w.ops as any).sh = (cmd: string, args: string[], cwd?: string) => (args.includes("push") ? { code: 1, out: "rejected" } : sh(cmd, args, cwd));
  assert.throws(() => openPullRequest(job), /push failed/);
  (w.ops as any).sh = (cmd: string, args: string[], cwd?: string) => (args[1] === "create" ? { code: 1, out: "GraphQL: something went wrong" } : sh(cmd, args, cwd));
  assert.throws(() => openPullRequest(job), /could not open the PR: GraphQL/);
});
