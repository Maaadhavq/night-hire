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
const { loadRecord, saveRecord } = await import("../src/fix/records.js");
const { headSha, loadState } = await import("../src/fix/job.js");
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

test("another project: every fact in the description is this job's own", async () => {
  const w = world(tmp, "shop-api", { "README.md": "# Shop\n\n```bash\nnpm install\nnpm start\n```\n", "package.json": "{}\n" });
  const job = await jobIn(w, "f00000000006", { cause: "start-fails", failedStep: "2", image: "docker.io/library/node:22-slim", summary: "The start command does not exist." });
  saveRecord(job, { sessionId: "sess_77aa" });
  setFile(job.dir, "package.json", '{"scripts": {"start": "node ."}}\n');
  await commitTurn(job, 1);
  job.state.proven = { sha: "x", proofs: ["- `node:22-slim`: passed, in 9 s", "- `node:24-slim`: passed, in 8 s"], provenOn: [], ms: 1 };
  job.state.redos = ["sonarqube", "new hires", "sonarqube"].map((by, i) => ({ sha: `${i}`, by, feedback: "", progress: false })) as any;
  const logged: any[] = [];
  job.log = (...line) => logged.push(line);
  openPullRequest(job);
  for (const call of w.gh) assert.equal(after(call, "--repo"), "o/shop-api", call.join(" "));
  const body = after(w.gh.find((a) => a[1] === "create")!, "--body");
  for (const part of [
    "clean `node:22-slim` container, setup stopped at step 2 (`npm start`). The start command does not exist.\n\n",
    "session `sess_77aa`", "- `node:22-slim`: passed, in 9 s\n- `node:24-slim`: passed, in 8 s\n\n", "(2 rounds)",
  ]) assert.ok(body.includes(part), `${part}\n---\n${body}`);
  const pr = { number: 7, url: "https://github.com/o/shop-api/pull/7" };
  assert.deepEqual(logged.at(-1)[2], { pr, commit: headSha(job) });
  assert.deepEqual(loadState("f00000000006")!.pr, pr, "a restart knows it");
});

test("a first ticket: SonarQube's own words, a title that isn't endless, and who judges the change", async () => {
  const { w, job } = await start("ticket", "f00000000007");
  job.state.ticket = { key: "k", rule: "python:S6903", severity: "MAJOR", type: "CODE_SMELL", message: "Don't use `utcnow` here.", file: "app/jobs.py", line: 42 };
  openPullRequest(job);
  const create = w.gh.find((a) => a[1] === "create")!, body = after(create, "--body");
  assert.equal(after(create, "--title"), "Night Hire: Don't use `utcnow` here (app/jobs.py)");
  for (const part of ["**First ticket:** SonarQube reports in `app/jobs.py`, line 42: Don't use `utcnow` here. (`python:S6903`, major)", "yours to judge"]) assert.ok(body.includes(part), body);
  assert.ok(!body.includes("What a new hire hit") && !body.includes("SonarQube reported problems"), body);
  job.state.ticket.message = "long ".repeat(60);
  openPullRequest(job);
  assert.ok(after(w.gh.find((a) => a[1] === "edit")!, "--title").length <= 120);
});

test("a dry run stops before GitHub", async () => {
  const { w, job } = await start("dry", "f00000000004");
  process.env.NIGHT_HIRE_DRY_RUN = "1";
  assert.deepEqual(openPullRequest(job), { next: "stop" });
  delete process.env.NIGHT_HIRE_DRY_RUN;
  assert.equal(w.gh.length, 0);
  assert.equal(w.file(job.state.branch, "requirements.txt"), "");
  const { status, check, provenOn, verifyMs, title, proofs } = loadRecord("f00000000004");
  assert.deepEqual({ status, check, provenOn, verifyMs, title, proofs }, { status: "dry-run-verified", check: 2, provenOn: [IMAGE("3.14")], verifyMs: 1000, title: "Night Hire: raise pydantic from 2.10.4 to 2.12.0", proofs: ["- `python:3.14-slim`: passed, in 1 s"] });
});

test("a push or a pull request that fails stops the step, so it is tried again later", async () => {
  const { w, job } = await start("fails", "f00000000005");
  const sh = w.ops.sh;
  (w.ops as any).sh = (cmd: string, args: string[], cwd?: string) => (args.includes("push") ? { code: 1, out: "rejected" } : sh(cmd, args, cwd));
  assert.throws(() => openPullRequest(job), /push failed/);
  (w.ops as any).sh = (cmd: string, args: string[], cwd?: string) => (args[1] === "create" ? { code: 1, out: "GraphQL: something went wrong" } : sh(cmd, args, cwd));
  assert.throws(() => openPullRequest(job), /could not open the PR: GraphQL/);
});
