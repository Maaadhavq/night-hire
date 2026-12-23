// Fix mode's two hooks: a failed check goes to the Fixer; a repo that sets up on every version gets a first ticket.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-tickets-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.NIGHT_HIRE_MODEL = "echo";
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { runShift } = await import("../src/shift.js");

const project = (name: string) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n\n\`\`\`bash\npip install -r requirements.txt\n\`\`\`\n`);
  return { repo: `file://${dir}`, lang: "python" as const };
};
const IMAGES = ["docker.io/library/python:3.12-slim", "docker.io/library/python:3.14-slim"];
const base = { exitCode: 0, timedOut: false, durationMs: 5, lastStep: 1, stdoutTail: "ok", stderrTail: "" };
/** old-pins fails on 3.14 only. */
const run = async (o: { repoDir: string; runId: string; image: string }) => (o.runId.includes("old-pins") && o.image.includes("3.14") ? { ...base, exitCode: 1, stderrTail: "Failed to build installable wheels\n╰─> pydantic-core" } : base);
const night = (over: object) => runShift({ hours: 0.05, rounds: 1, targets: [project("fine"), project("old-pins")], deps: { run: run as any, mentor: async () => null }, images: () => IMAGES, sweep: async () => {}, remoteHead: () => null, ...over });
const fresh = () => { for (const f of ["shift.json", "round.json"]) fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, f), { force: true }); fs.rmSync(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "results"), { recursive: true, force: true }); };
const logOf = (id: string) => fs.readFileSync(path.join(process.env.NIGHT_HIRE_RUNS_DIR!, id, "night-shift.log"), "utf8");

test("one round, then the shift ends by itself; the failed check goes to the Fixer, the healthy repo gets a ticket", async () => {
  fresh();
  const failed: string[] = [], passed: string[] = [];
  const r = await night({ onFailure: async (x: any) => { failed.push(x.runId); }, onPass: async (x: any, ctx: any) => { passed.push(`${x.runId} ${ctx.nightId === r0(x.runId)}`); } });
  assert.equal(r.checks, 4);
  assert.deepEqual(failed, [`${r.nightId}-old-pins-3.14`]);
  assert.deepEqual(passed, [`${r.nightId}-fine-3.14 true`], "once per repo, with its newest version's check; never for a repo that fails somewhere");
  assert.match(logOf(r.nightId), /\sEND\s/);
});
const r0 = (runId: string) => runId.replace(/-(fine|old-pins)-.*$/, "");

test("check mode calls no hooks", async () => {
  fresh();
  const calls: string[] = [];
  await night({ mode: "check", onFailure: async () => { calls.push("fix"); }, onPass: async () => { calls.push("ticket"); } });
  assert.deepEqual(calls, []);
});

test("a hook that crashes is logged and does not stop the night", async () => {
  fresh();
  const r = await night({ onFailure: async () => { throw new Error("boom"); }, onPass: async () => { throw new Error("bang"); } });
  assert.match(logOf(r.nightId), /ERROR .*fix for .*old-pins-3\.14 crashed: boom/);
  assert.match(logOf(r.nightId), /ERROR .*first ticket for .*fine-3\.14 crashed: bang/);
  assert.match(logOf(r.nightId), /\sEND\s/);
});

test("after a restart finished checks are not done again, but an unfinished fix or ticket is offered again", async () => {
  fresh();
  const calls: string[] = [];
  const hooks = { onFailure: async (x: any) => { calls.push(`fix ${x.runId.slice(-13)}`); }, onPass: async (x: any) => { calls.push(`ticket ${x.runId.slice(-9)}`); } };
  const first = await night(hooks);
  const again = await night(hooks);
  assert.equal(again.nightId, first.nightId);
  assert.equal(again.checks, 0);
  assert.deepEqual(calls, ["fix old-pins-3.14", "ticket fine-3.14", "fix old-pins-3.14", "ticket fine-3.14"]);
});
