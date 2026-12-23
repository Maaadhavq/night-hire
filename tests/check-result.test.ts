// What a check leaves behind: its result with all facts, the words in the night's log, and no result when the check itself broke.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-result-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { runRepoCheck, resultPath, checkpointPath } = await import("../src/runner.js");
const { checkWorkflow } = await import("../src/workflow.js");

const git = (cwd: string, ...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).stdout.trim();
function project(name: string, files: Record<string, string>): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
  return dir;
}
const lines: string[] = [], data: any[] = [];
const event = (kind: string, _repo: string | null, step: string | null, msg: string, d?: unknown) => { lines.push([kind, step, msg].filter(Boolean).join(" ")); if (kind === "RESULT") data.push(d); };
const played = (over: object = {}) => async () => ({ exitCode: 0, timedOut: false, durationMs: 4_200, lastStep: 2, stdoutTail: "", stderrTail: "", ...over });
const check = (dir: string, runId: string, tag = "3.14") => ({ nightId: "n", owner: "me", repo: `file://${dir}`, image: `docker.io/library/python:${tag}-slim`, runId });
const mentor = async () => null;

test("a passed check: the commit it saw, what the app said, and the same facts in the file, the log and the answer", async () => {
  const dir = project("shop", { "README.md": "# Shop\n\n```bash\npip install -r requirements.txt\nflask run\n```\n", "requirements.txt": "flask\n" });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  const r = await runRepoCheck(check(dir, "n-shop-3.13", "3.13"), { event, run: played({ ready: "the app answered on port 5000", database: "ready" }), mentor });
  assert.deepEqual([r.status, r.commit, r.ready, r.database, typeof r.durationMs, r.runId, r.image], ["pass", git(dir, "rev-parse", "--short", "HEAD"), "the app answered on port 5000", "ready", "number", "n-shop-3.13", "docker.io/library/python:3.13-slim"]);
  assert.ok(!Number.isNaN(Date.parse(r.finishedAt)));
  assert.equal(lines.at(-1), "RESULT pass on python:3.13-slim");
  assert.deepEqual(JSON.parse(fs.readFileSync(resultPath("n-shop-3.13"), "utf8")), JSON.parse(JSON.stringify(r)));
  assert.deepEqual(JSON.parse(JSON.stringify(data.at(-1))), JSON.parse(JSON.stringify(r)));
  assert.equal(r.mentor, undefined, "an empty text is no answer");
});

test("a README without commands: what was missing is a finding, and a folder without git has no commit", async () => {
  const dir = project("quiz", { "README.md": "# Quiz\n\nA quiz.\n", "index.html": "<p>hi</p>" });
  const r = await runRepoCheck(check(dir, "n-quiz-3.14"), { event, run: played(), mentor });
  assert.deepEqual([r.status, r.cause, r.failedStep, r.commit, r.ready], ["fail", "no-setup-steps", "0", undefined, undefined]);
  assert.deepEqual(r.findings?.map((f) => f.kind), ["no-setup-steps"]);
  assert.equal(lines.at(-1), "RESULT fail: no-setup-steps on python:3.14-slim");
});

test("when the check itself breaks, nothing is saved, and the next try goes on where it stopped", async () => {
  const dir = project("notes", { "README.md": "# Notes\n\n```bash\npip install -r requirements.txt\n```\n", "requirements.txt": "flask\n" });
  let calls = 0;
  const run = async () => { if (++calls === 1) throw new Error("no container today"); return (await played()()); };
  const broken = await runRepoCheck(check(dir, "n-notes-3.14"), { event, run, mentor });
  assert.deepEqual([broken.status, broken.cause, broken.fixKind], ["error", "crew-error", "infra"]);
  assert.match(broken.summary ?? "", /^The check itself failed: .*no container today/);
  assert.ok((broken.summary ?? "").length <= 240);
  assert.match(lines.at(-1)!, /^ERROR The check itself failed: /);
  assert.ok(!fs.existsSync(resultPath("n-notes-3.14")) && fs.existsSync(checkpointPath("n-notes-3.14")));
  const second = await runRepoCheck(check(dir, "n-notes-3.14"), { event, run, mentor });
  assert.deepEqual([second.status, second.resumed], ["pass", true]);
  assert.ok(lines.includes('RESUME continued n-notes-3.14 after "plan"; skipped 3 finished step(s): clone, read, plan'), lines.join("\n"));
  assert.equal(lines.filter((l) => l.startsWith("STEP 1/5")).length, 3, "each project was cloned once");
});

test("a clone that fails is tried again: the retry belongs to the step, the tool gets only what it asks for", () => {
  const clone = (checkWorkflow() as any).nodes.find((n: any) => n.id === "clone");
  assert.deepEqual(Object.keys(clone.config.arguments).sort(), ["owner", "repo", "runId"]);
  assert.deepEqual(clone.config.retry, { maxAttempts: 3, backoffMs: 5000 });
});
