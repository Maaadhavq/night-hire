// Keyless replay for judges: no keys, no containers, no network, under a minute.
// One New Hire check on a bundled tiny repo is killed mid-attempt, then resumed; then the morning report is printed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export async function runReplay(print: (line: string) => void = console.log): Promise<{ log: string; report: string }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "night-hire-replay-"));
  // src/paths.ts reads these when it is first imported, so set them before importing anything that uses it.
  process.env.NIGHT_HIRE_MODEL = "echo";
  process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
  process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
  process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
  const { runRepoCheck } = await import("./runner.js");
  const { openNightLog } = await import("./log.js");
  const { buildMorningReport } = await import("./report.js");

  const nightId = "night-replay";
  const runsDir = process.env.NIGHT_HIRE_RUNS_DIR!;
  const log = openNightLog(nightId, runsDir);
  const event = (kind: string, repo: string | null, step: string | null, msg: string, data?: unknown) => {
    log.event(kind, repo, step, msg, data as any);
    print(`${kind.padEnd(7)} ${repo ? repo.split("/").pop() + " " : ""}${step ? step + " " : ""}${msg}`);
  };
  const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "examples", "replay-repo");
  let attempts = 0;
  const run = async () => {
    attempts++;
    if (attempts === 1) throw new Error("planned kill -9 (replay): the process died mid-attempt");
    return {
      exitCode: 1, timedOut: false, durationMs: 28_000, lastStep: 1,
      stdoutTail: "::step 1::\nCollecting pydantic==2.10.4\n",
      stderrTail: "error: failed-wheel-build-for-install\n× Failed to build installable wheels for some pyproject.toml based projects\n╰─> pydantic-core",
    };
  };
  const check = { nightId, owner: "local", repo: `file://${repoDir}`, image: "docker.io/library/python:3.14-slim", runId: `${nightId}-replay-repo-3.14` };
  const deps = { event, run, mentor: async () => null };

  event("START", null, null, "replay: one repo, one Python version; the first attempt is killed on purpose");
  await runRepoCheck(check, deps); // dies mid-attempt: checkpoint after "plan" stays on disk
  event("CHAOS", null, null, "planned kill -9 #1 (replay); restarting");
  await runRepoCheck(check, deps); // resumes at "attempt", does not clone, read or plan again
  event("END", null, null, "replay done");

  const report = buildMorningReport({ nightId, runsDir, workDir: process.env.NIGHT_HIRE_WORK_DIR! });
  print("\n" + report.markdown);
  return { log: fs.readFileSync(path.join(runsDir, nightId, "night-shift.log"), "utf8"), report: report.markdown };
}
