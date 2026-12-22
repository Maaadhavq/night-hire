// Omega tools for one New Hire check: clone -> read -> plan -> attempt -> diagnose.
// Every tool is idempotent (a re-run after a kill gives the same outcome) and logs what it did.
import fs from "node:fs";
import { GIT } from "./bins.js";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { tool, runAgent } from "@future-agi/omega-core";
import { workDir } from "./paths.js";
import { extractSetupScript, toShellScript } from "./readme.js";
import { runInContainer, type RunOpts, type RunResult } from "./podman.js";
import { diagnose } from "./diagnose.js";
import { makeModel } from "./models.js";

export type EventFn = (kind: string, repo: string | null, step: string | null, msg: string, data?: unknown) => void;

export interface ToolDeps {
  event: EventFn;
  /** Runs the setup script in a fresh container (replaced by a fake in tests and the replay). */
  run?: (opts: RunOpts) => Promise<RunResult>;
  /** Asks the Mentor agent about an error no rule matched; returns one line or null. */
  mentor?: (repo: string, tails: string) => Promise<string | null>;
  /** Seconds one setup attempt may take. */
  attemptTimeoutSec?: number;
}

/** All tool inputs are strings: values travel between workflow steps through `{{...}}` templates. */
const strings = (...keys: string[]) => ({
  type: "object",
  properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
  required: keys,
  additionalProperties: true,
});

const README_NAMES = ["README.md", "readme.md", "Readme.md", "README.rst", "README.txt", "README"];

/** The Mentor: an Omega agent on Gemma 4 (Google free tier) with the local Ollama model as fallback. */
/**
 * The setup steps a new hire follows: the README's own commands, or, when the README gives none, the obvious install
 * (marked as inferred). The check and the Fixer's second new hire both plan with this, so they follow the same steps.
 */
export function planSteps(readme: string, files: string[]): { steps: any[]; findings: any[] } {
  const { steps, findings } = extractSetupScript(readme);
  if (steps.length === 0 && files.includes("requirements.txt")) {
    steps.push({ n: 1, command: "pip install -r requirements.txt", source: "inferred", kind: "setup" });
  } else if (steps.length === 0 && files.includes("package.json")) {
    steps.push({ n: 1, command: "npm install", source: "inferred", kind: "setup" });
  }
  return { steps, findings };
}

/** The Mentor's one answer line (`cause: ...; fix: doc|code|needs-you|infra`), with any thinking out loud dropped. */
export function mentorAnswer(raw: string): string | null {
  const text = raw.replace(/<thought>[\s\S]*?(<\/thought>|$)/gi, "");
  const line = text
    .split("\n")
    .map((l) => l.trim().replace(/^[`*]+|[`*]+$/g, ""))
    .find((l) => /cause:\s*.+;\s*fix:\s*(doc|code|needs-you|infra)/i.test(l));
  return line ? line.slice(0, 200) : null;
}

export async function askMentor(repo: string, tails: string): Promise<string | null> {
  try {
    const provider = makeModel();
    const out: any = await runAgent(
      {
        name: "Mentor",
        instructions:
          "You help a new developer whose setup of a repository failed. You see only the end of the setup log. " +
          "Reply with exactly one line: `cause: <a few plain words>; fix: doc|code|needs-you|infra`. " +
          "Use infra for network or registry trouble, needs-you for missing secrets, databases or anything a person must decide.",
        model: (provider as any).id,
      } as any,
      `Repository: ${repo}\nEnd of the setup log:\n${tails.slice(-3000)}`,
      { providers: [provider], providerDefaults: false } as any,
    );
    return mentorAnswer(String(out?.content ?? out?.text ?? "")); // anything else is noise: the rules' diagnosis stands
  } catch {
    return null; // a model outage never stops the night: the rule-based diagnosis stands
  }
}

export function makeTools(deps: ToolDeps) {
  const run = deps.run ?? runInContainer;
  const ev = deps.event;

  const cloneRepo = tool({
    name: "clone_repo",
    description: "Fresh shallow clone of the target repository into the night's work folder.",
    inputSchema: strings("owner", "repo", "runId"),
    annotations: { idempotent: true }, // Omega re-runs a step cut off by a kill only if it is idempotent
    execute: async (input: any) => {
      const dest = path.join(workDir, "clones", input.runId);
      fs.rmSync(dest, { recursive: true, force: true }); // a re-run after a kill starts clean
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (String(input.repo).startsWith("file://")) {
        fs.cpSync(String(input.repo).slice("file://".length), dest, { recursive: true });
      } else {
        const r = spawnSync(GIT, ["clone", "--depth", "1", `https://github.com/${input.owner}/${input.repo}`, dest], {
          encoding: "utf8",
          timeout: 300_000,
        });
        if (r.status !== 0) throw new Error(`git clone failed: ${(r.stderr || "").slice(-300)}`);
      }
      const sha = spawnSync(GIT, ["-C", dest, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout?.trim() || "local";
      ev("STEP", input.repo, "1/5", `clone: ${sha}`);
      return { dir: dest, sha };
    },
  } as any);

  const readReadme = tool({
    name: "read_readme",
    description: "Reads the README (all a new hire gets) and the list of top-level files.",
    inputSchema: strings("dir", "repo"),
    annotations: { idempotent: true, readOnly: true }, // Omega reads these from annotations
    execute: async (input: any) => {
      const files = fs.readdirSync(input.dir);
      const name = README_NAMES.find((n) => files.includes(n));
      const readme = name ? fs.readFileSync(path.join(input.dir, name), "utf8") : "";
      ev("STEP", input.repo, "2/5", `read: ${name ?? "no README"} (${readme.length} chars)`);
      return { readme, files: files.join(",") };
    },
  } as any);

  const planScript = tool({
    name: "plan_script",
    description: "Turns the README into an explicit setup script, exactly as a newcomer would follow it.",
    inputSchema: strings("readme", "files", "repo"),
    annotations: { idempotent: true }, // Omega re-runs a step cut off by a kill only if it is idempotent
    execute: async (input: any) => {
      const { steps, findings } = planSteps(String(input.readme), String(input.files).split(","));
      const script = toShellScript(steps);
      const kinds = findings.map((f: any) => f.kind).join(",");
      ev("STEP", input.repo, "3/5", `plan: ${steps.length} steps${kinds ? `; findings: ${kinds}` : ""}`, {
        steps: steps.map((s: any) => `${s.n}. ${s.command}`),
      });
      return { script, stepCount: String(steps.length), findings: kinds, stepsText: steps.map((s: any) => s.command).join("\n") };
    },
  } as any);

  const attemptSetup = tool({
    name: "attempt_setup",
    description: "Runs the setup script in a brand-new container with only the fresh clone mounted.",
    inputSchema: strings("dir", "image", "runId", "script", "repo"),
    annotations: { idempotent: true }, // Omega re-runs a step cut off by a kill only if it is idempotent
    execute: async (input: any) => {
      const r = await run({
        image: input.image,
        runId: input.runId,
        repoDir: input.dir,
        script: input.script,
        timeoutSec: deps.attemptTimeoutSec ?? 1200,
      });
      // An interactive app that printed its prompt and then met the end of input started fine: the new hire simply
      // has no keyboard (Python's input() raises EOFError when stdin is closed).
      const interactive = r.exitCode !== 0 && !r.timedOut && /EOFError: EOF when reading a line/.test(`${r.stdoutTail}\n${r.stderrTail}`);
      const ok = (r.exitCode === 0 && !r.timedOut) || interactive;
      ev("STEP", input.repo, "4/5", `attempt on ${String(input.image).split("/").pop()}: ${interactive ? "passed (the app started and waited for keyboard input)" : ok ? "passed" : r.timedOut ? "timed out" : `failed at step ${r.lastStep} (exit ${r.exitCode})`} in ${Math.round(r.durationMs / 1000)} s`);
      return {
        exitCode: interactive ? "0" : String(r.exitCode),
        timedOut: String(r.timedOut),
        durationMs: String(r.durationMs),
        failedStep: String(r.lastStep),
        stdoutTail: r.stdoutTail,
        stderrTail: r.stderrTail,
      };
    },
  } as any);

  const diagnoseFailure = tool({
    name: "diagnose_failure",
    description: "The Mentor: rule table first, the Mentor agent only when no rule matches.",
    inputSchema: strings("repo", "exitCode", "timedOut", "failedStep", "stdoutTail", "stderrTail", "findings"),
    annotations: { idempotent: true }, // Omega re-runs a step cut off by a kill only if it is idempotent
    execute: async (input: any) => {
      if (input.exitCode === "0" && input.timedOut !== "true") {
        ev("STEP", input.repo, "5/5", "diagnose: nothing to diagnose, setup passed");
        return { status: "pass", cause: "none", fixKind: "none", fingerprint: "", confident: "true", summary: "A new hire could set it up." };
      }
      const findings = String(input.findings || "").split(",").filter(Boolean);
      const stderr = input.timedOut === "true" ? `${input.stderrTail}\nport never opened (timed out)` : input.stderrTail;
      const d = diagnose({ repo: input.repo, step: String(input.failedStep), stdoutTail: input.stdoutTail, stderrTail: stderr, findings });
      let mentorNote = "";
      if (d.cause === "unknown") {
        const note = await (deps.mentor ?? askMentor)(input.repo, `${input.stdoutTail}\n${stderr}`);
        if (note) mentorNote = note;
      }
      ev("STEP", input.repo, "5/5", `diagnose: ${d.cause} (${d.fixKind})${mentorNote ? `; Mentor: ${mentorNote}` : ""}`);
      return { status: "fail", failedStep: String(input.failedStep), ...d, confident: String(d.confident), mentor: mentorNote };
    },
  } as any);

  return [cloneRepo, readReadme, planScript, attemptSetup, diagnoseFailure];
}
