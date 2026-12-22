// Runs (or resumes) one New Hire check with Omega's workflow runner and a checkpoint saved after every step.
import fs from "node:fs";
import path from "node:path";
import { AgentWorkflowRunner, OmegaRuntime, ToolRegistry, ProviderRegistry, echoModel } from "@future-agi/omega-core";
import { workDir } from "./paths.js";
import { saveJson, loadJson } from "./state.js";
import { checkWorkflow } from "./workflow.js";
import { makeTools, type ToolDeps } from "./tools.js";

export interface RepoCheck {
  nightId: string;
  owner: string;
  repo: string;
  image: string;
  runId: string;
}

export interface CheckResult {
  runId: string;
  repo: string;
  image: string;
  status: "pass" | "fail" | "error";
  failedStep?: string;
  cause?: string;
  fixKind?: string;
  fingerprint?: string;
  confident?: boolean;
  summary?: string;
  mentor?: string;
  findings?: { kind: string; detail?: string }[];
  durationMs?: number;
  finishedAt: string;
  resumed?: boolean;
  /** Short SHA of the commit that was checked. */
  commit?: string;
  /** What the app did once it was up ("the app answered on port 8000"). */
  ready?: string;
  /** Set when the new hire got the empty PostgreSQL the README asks for ("ready"), or it did not start ("failed"). */
  database?: string;
}

export const checkpointPath = (runId: string) => path.join(workDir, "checkpoints", `${runId}.json`);
export const resultPath = (runId: string) => path.join(workDir, "results", `${runId}.json`);

export async function runRepoCheck(check: RepoCheck, deps: ToolDeps): Promise<CheckResult> {
  // Omega's tool journal: a resumed run replays tool calls that already succeeded instead of repeating them.
  process.env.OMEGA_TOOL_JOURNAL_DIR ||= path.join(workDir, "journal");
  fs.mkdirSync(path.join(workDir, "checkpoints"), { recursive: true });
  fs.mkdirSync(path.join(workDir, "results"), { recursive: true });

  const tools = new ToolRegistry();
  for (const t of makeTools(deps)) tools.register(t as any);
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(echoModel()) } as any);
  const cpFile = checkpointPath(check.runId);
  const runner = new AgentWorkflowRunner({
    runtime,
    durability: "sync",
    onCheckpoint: (cp: unknown) => saveJson(cpFile, cp), // temp file + rename: never half-written
  } as any);

  const workflow = checkWorkflow();
  const input = { input: { owner: check.owner, repo: check.repo, image: check.image, runId: check.runId } };
  const started = Date.now();
  const saved: any = loadJson(cpFile, null);
  let out: any;
  let resumed = false;
  if (saved && Array.isArray(saved.completedNodeIds) && !saved.completedNodeIds.includes("out")) {
    resumed = true;
    const done = saved.completedNodeIds.filter((id: string) => id !== "input");
    deps.event("RESUME", check.repo, null, `continued ${check.runId} after "${done[done.length - 1] ?? "start"}"; skipped ${done.length} finished step(s): ${done.join(", ") || "none"}`);
    out = await runner.resume(workflow, input as any, { checkpoint: saved } as any);
  } else {
    out = await runner.run(workflow, input as any);
  }

  const content = out?.output?.content ?? {};
  const failed = out?.status !== "succeeded";
  const result: CheckResult = {
    runId: check.runId,
    repo: check.repo,
    image: check.image,
    status: failed ? "error" : content.status === "pass" ? "pass" : "fail",
    failedStep: content.failedStep ?? undefined,
    cause: failed ? "crew-error" : content.cause,
    fixKind: failed ? "infra" : content.fixKind,
    fingerprint: content.fingerprint || undefined,
    confident: content.confident === "true" || content.confident === true,
    summary: failed ? `The check itself failed: ${JSON.stringify(out?.output?.error ?? out?.output ?? "unknown").slice(0, 200)}` : content.summary,
    mentor: content.mentor || undefined,
    findings: [],
    durationMs: Date.now() - started,
    finishedAt: new Date().toISOString(),
    resumed,
  };
  // Findings from the plan step, for the morning report; the commit from the clone step.
  const cp: any = loadJson(cpFile, null);
  const sha = cp?.state?.nodes?.clone?.content?.sha;
  if (sha && sha !== "local") result.commit = String(sha);
  const kinds = String(cp?.state?.nodes?.plan?.content?.findings ?? "").split(",").filter(Boolean);
  result.findings = kinds.map((kind) => ({ kind }));
  const attempt = cp?.state?.nodes?.attempt?.content ?? {};
  if (attempt.ready) result.ready = String(attempt.ready);
  if (attempt.database) result.database = String(attempt.database);
  if (!failed) {
    saveJson(resultPath(check.runId), result);
    deps.event("RESULT", check.repo, null, `${result.status}${result.cause && result.cause !== "none" ? `: ${result.cause}` : ""} on ${check.image.split("/").pop()}`, result);
  } else {
    deps.event("ERROR", check.repo, null, result.summary ?? "check failed");
  }
  return result;
}
