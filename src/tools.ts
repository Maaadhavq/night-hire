// The five idempotent Omega tools for one repository check: clone, read, plan, attempt and diagnose.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tool } from "@future-agi/omega-core";
import { GIT } from "./bins.js";
import { diagnose, noInstructions } from "./diagnose.js";
import { askMentor } from "./mentor.js";
import { workDir } from "./paths.js";
import { README_NAMES, ENV_EXAMPLES, langOf, planSteps, planScript } from "./plan.js";
import { outcome, runInContainer, type RunOpts, type RunResult } from "./podman.js";
import { postgresFor } from "./readme.js";

export * from "./plan.js";
export * from "./mentor.js";

export type EventFn = (kind: string, repo: string | null, step: string | null, msg: string, data?: unknown) => void;

export interface ToolDeps {
  event: EventFn;
  run?: (opts: RunOpts) => Promise<RunResult>;
  mentor?: (repo: string, tails: string) => Promise<string | null>;
  attemptTimeoutSec?: number;
}

export const ATTEMPT_SEC = 1800;

const CLONE_TIMEOUT_MS = 5 * 60_000;
const execFileAsync = promisify(execFile);

function strSchema(keys: string[]) {
  const properties: Record<string, { type: "string" }> = {};
  for (const key of keys) properties[key] = { type: "string" };
  return { type: "object", properties, required: keys, additionalProperties: true };
}

function makeTool(name: string, description: string, keys: string[], execute: (input: Record<string, string>) => Promise<Record<string, string>>) {
  return tool({
    name,
    description,
    inputSchema: strSchema(keys),
    annotations: { idempotent: true },
    execute,
  } as any);
}

function dbNote(database?: RunResult["database"]): string {
  if (database === "ready") return " (with an empty PostgreSQL)";
  if (database === "failed") return " (PostgreSQL did not start: the crew's problem)";
  return "";
}

export function attemptWords(r: RunResult): string {
  const res = outcome(r);
  if (res.interactive) return "passed (the app started and waited for keyboard input)";
  let base: string;
  if (res.ok) {
    base = r.ready?.startsWith("the app answered") ? `passed, ${r.ready}` : "passed";
  } else if (r.timedOut) {
    base = "timed out";
  } else {
    base = `failed at step ${r.lastStep} (exit ${r.exitCode})`;
  }
  return base + dbNote(r.database);
}

function errStderr(err: unknown): string {
  if (err && typeof err === "object" && "stderr" in err) {
    return String((err as { stderr: unknown }).stderr);
  }
  return err instanceof Error ? err.message : String(err);
}

async function readSha(dir: string): Promise<string> {
  if (!fs.existsSync(path.join(dir, ".git"))) return "local";
  try {
    const { stdout } = await execFileAsync(GIT, ["-C", dir, "rev-parse", "--short", "HEAD"]);
    return stdout.trim() || "local";
  } catch {
    // Missing git metadata or unreachable git binary means we treat the copy as local.
    return "local";
  }
}

function readFirst(dir: string, names: string[]): { name: string; text: string } | null {
  for (const name of names) {
    const full = path.join(dir, name);
    if (fs.existsSync(full)) return { name, text: fs.readFileSync(full, "utf8") };
  }
  return null;
}

function cloneRepoTool(event: EventFn) {
  return makeTool(
    "clone_repo",
    "Clone a repository (or copy a file:// directory) into the work directory.",
    ["owner", "repo", "runId"],
    async ({ owner, repo, runId }) => {
      const dir = path.join(workDir, "clones", runId);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      if (repo.startsWith("file://")) {
        fs.cpSync(repo.slice("file://".length), dir, { recursive: true });
      } else {
        try {
          await execFileAsync(GIT, ["clone", "--depth", "1", `https://github.com/${owner}/${repo}`, dir], {
            timeout: CLONE_TIMEOUT_MS,
          });
        } catch (err) {
          throw new Error(`git clone failed: ${errStderr(err).slice(-300)}`);
        }
      }
      const sha = await readSha(dir);
      event("STEP", repo, "1/5", `clone: ${sha}`);
      return { dir, sha };
    },
  );
}

function readReadmeTool(event: EventFn) {
  return makeTool(
    "read_readme",
    "Read the README, list top-level files, and detect whether PostgreSQL is requested.",
    ["dir", "repo"],
    async ({ dir, repo }) => {
      const found = readFirst(dir, README_NAMES);
      const readme = found?.text ?? "";
      const envFile = readFirst(dir, ENV_EXAMPLES);
      const database = postgresFor(readme, envFile?.text ?? "");
      const files = fs.readdirSync(dir).sort().join(",");
      const hasReadme = readme.trim().length > 0 ? "true" : "false";
      let msg = found ? `read: ${found.name} (${readme.length} chars)` : "read: no README (0 chars)";
      if (database) {
        const dbName = database.split("/")[1] || database;
        msg += `; it asks for PostgreSQL (database ${dbName})`;
      }
      event("STEP", repo, "2/5", msg);
      return { readme, files, database, hasReadme };
    },
  );
}

function planScriptTool(event: EventFn) {
  return makeTool(
    "plan_script",
    "Extract setup steps from the README and build the shell script to run.",
    ["readme", "files", "image", "repo"],
    async ({ readme, files, image, repo }) => {
      const fileList = files ? files.split(",").filter(Boolean) : [];
      const plan = planSteps(readme, fileList, langOf(image));
      const script = planScript(plan);
      const stepCount = String(plan.steps.length);
      const findings = plan.findings.map((f) => f.kind).join(",");
      const stepsText = plan.steps.map((s) => s.command).join("\n");
      let msg = `plan: ${plan.steps.length} steps`;
      if (plan.prereqs.length > 0) msg += `, after ${plan.prereqs.join(" and ")}`;
      if (findings) msg += `; findings: ${findings}`;
      event("STEP", repo, "3/5", msg, { steps: plan.steps.map((s) => `${s.n}. ${s.command}`) });
      return { script, stepCount, findings, stepsText };
    },
  );
}

function attemptSetupTool(event: EventFn, run: (opts: RunOpts) => Promise<RunResult>, timeoutSec: number) {
  return makeTool(
    "attempt_setup",
    "Run the planned setup script inside a clean container.",
    ["dir", "image", "runId", "script", "stepCount", "database", "repo"],
    async ({ dir, image, runId, script, stepCount, database, repo }) => {
      if (stepCount === "0") {
        event("STEP", repo, "4/5", "attempt: nothing to run, the README gives no commands");
        return {
          exitCode: "0",
          timedOut: "false",
          durationMs: "0",
          failedStep: "0",
          stdoutTail: "",
          stderrTail: "",
          errors: "",
          ready: "",
          database: "",
        };
      }
      const res = await run({ image, runId, repoDir: dir, script, timeoutSec, database });
      const out = outcome(res);
      const shortImage = image.split("/").pop() ?? image;
      const secs = Math.round(res.durationMs / 1000);
      event("STEP", repo, "4/5", `attempt on ${shortImage}: ${attemptWords(res)} in ${secs} s`);
      return {
        exitCode: out.interactive ? "0" : String(res.exitCode ?? ""),
        timedOut: String(res.timedOut),
        durationMs: String(res.durationMs),
        failedStep: String(res.lastStep),
        stdoutTail: res.stdoutTail,
        stderrTail: res.stderrTail,
        errors: res.errors ?? "",
        ready: res.ready ?? "",
        database: res.database ?? "",
      };
    },
  );
}

function diagnoseFailureTool(event: EventFn, mentor: (repo: string, tails: string) => Promise<string | null>) {
  return makeTool(
    "diagnose_failure",
    "Classify the outcome of the setup attempt and ask the Mentor when unknown.",
    ["repo", "exitCode", "timedOut", "failedStep", "stdoutTail", "stderrTail", "errors", "findings", "hasReadme"],
    async ({ repo, exitCode, timedOut, failedStep, stdoutTail, stderrTail, errors, findings, hasReadme }): Promise<Record<string, string>> => {
      const passed = exitCode === "0" && timedOut !== "true";
      const findingList = findings ? findings.split(",").filter(Boolean) : [];
      if (passed && findingList.includes("no-setup-steps")) {
        const d = noInstructions(repo, hasReadme !== "false");
        event("STEP", repo, "5/5", `diagnose: ${d.cause} (${d.fixKind})`);
        return {
          status: "fail",
          failedStep: "0",
          cause: d.cause,
          fixKind: d.fixKind,
          fingerprint: d.fingerprint,
          confident: String(d.confident),
          summary: d.summary,
          mentor: "",
        };
      }
      if (passed) {
        event("STEP", repo, "5/5", "diagnose: nothing to diagnose, setup passed");
        return {
          status: "pass",
          cause: "none",
          fixKind: "none",
          fingerprint: "",
          confident: "true",
          summary: "A new hire could set it up.",
        };
      }
      const isTimedOut = timedOut === "true" || exitCode === "124";
      const d = diagnose({ repo, step: failedStep, stdoutTail, stderrTail, errors, timedOut: isTimedOut, findings: findingList });
      let mentorNote = "";
      if (d.cause === "unknown") {
        const tails = [stdoutTail, stderrTail, errors].filter(Boolean).join("\n");
        mentorNote = (await mentor(repo, tails)) ?? "";
      }
      const msg = mentorNote ? `diagnose: ${d.cause} (${d.fixKind}); Mentor: ${mentorNote}` : `diagnose: ${d.cause} (${d.fixKind})`;
      event("STEP", repo, "5/5", msg);
      return {
        status: "fail",
        failedStep,
        cause: d.cause,
        fixKind: d.fixKind,
        fingerprint: d.fingerprint,
        confident: String(d.confident),
        summary: d.summary,
        mentor: mentorNote,
      };
    },
  );
}

export function makeTools(deps: ToolDeps): unknown[] {
  const run = deps.run ?? runInContainer;
  const mentor = deps.mentor ?? askMentor;
  const timeoutSec = deps.attemptTimeoutSec ?? ATTEMPT_SEC;
  return [
    cloneRepoTool(deps.event),
    readReadmeTool(deps.event),
    planScriptTool(deps.event),
    attemptSetupTool(deps.event, run, timeoutSec),
    diagnoseFailureTool(deps.event, mentor),
  ];
}
