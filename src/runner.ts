// Runs a single repository check as an Omega workflow with checkpoint and resume.
import fs from "node:fs";
import path from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  ProviderRegistry,
  echoModel,
} from "@future-agi/omega-core";
import { workDir } from "./paths.js";
import { loadJson, saveJson } from "./state.js";
import { makeTools, type ToolDeps } from "./tools.js";
import { checkWorkflow } from "./workflow.js";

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
  finishedAt: string;
  failedStep?: string;
  cause?: string;
  fixKind?: string;
  fingerprint?: string;
  confident?: boolean;
  summary?: string;
  mentor?: string;
  findings?: { kind: string; detail?: string }[];
  // Duration of this whole run in milliseconds.
  durationMs?: number;
  resumed?: boolean;
  // Short git hash of what was checked.
  commit?: string;
  ready?: string;
  database?: string;
}

export function checkpointPath(runId: string): string {
  return path.join(workDir, "checkpoints", `${runId}.json`);
}

export function resultPath(runId: string): string {
  return path.join(workDir, "results", `${runId}.json`);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseConfident(value: unknown): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function buildRunner(deps: ToolDeps, onCheckpoint: (cp: unknown) => void): AgentWorkflowRunner {
  const tools = new ToolRegistry();
  for (const tool of makeTools(deps)) {
    tools.register(tool as any);
  }
  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry().register(echoModel()),
  } as any);
  return new AgentWorkflowRunner({
    runtime,
    durability: "sync",
    onCheckpoint,
  } as any);
}

function loadResumableCheckpoint(cpFile: string): any | null {
  if (!fs.existsSync(cpFile)) return null;
  const cp = loadJson(cpFile, null);
  if (!cp || !Array.isArray(cp.completedNodeIds) || cp.completedNodeIds.includes("out")) {
    return null;
  }
  return cp;
}

function logResume(checkpoint: any, check: RepoCheck, deps: ToolDeps): void {
  const done = Array.from(
    new Set((checkpoint.completedNodeIds as string[]).filter((id) => id !== "input" && id !== "out")),
  );
  if (done.length > 0) {
    const lastStep = done[done.length - 1];
    deps.event(
      "RESUME",
      check.repo,
      null,
      `continued ${check.runId} after "${lastStep}"; skipped ${done.length} finished step(s): ${done.join(", ")}`,
    );
    return;
  }
  deps.event("RESUME", check.repo, null, `continued ${check.runId} after "start"; skipped 0 finished step(s): none`);
}

function extractFindings(raw: unknown): { kind: string; detail?: string }[] | undefined {
  const text = nonEmpty(raw);
  if (!text) return undefined;
  const items = text
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((kind) => ({ kind }));
  return items.length > 0 ? items : undefined;
}

function buildErrorResult(
  check: RepoCheck,
  out: any,
  durationMs: number,
  resumed: boolean,
): CheckResult {
  const raw = out?.error ?? out?.output ?? out;
  const detail = typeof raw === "string" ? raw : JSON.stringify(raw);
  return {
    runId: check.runId,
    repo: check.repo,
    image: check.image,
    status: "error",
    finishedAt: new Date().toISOString(),
    cause: "crew-error",
    fixKind: "infra",
    summary: `The check itself failed: ${String(detail ?? "").slice(0, 200)}`,
    durationMs,
    resumed,
  };
}

function buildResult(
  check: RepoCheck,
  out: any,
  lastCp: any,
  durationMs: number,
  resumed: boolean,
): CheckResult {
  if (out?.status !== "succeeded") {
    return buildErrorResult(check, out, durationMs, resumed);
  }
  const ans = out?.output?.content ?? {};
  const nodes = lastCp?.state?.nodes ?? {};
  const sha = nonEmpty(nodes.clone?.content?.sha);
  const commit = sha && sha !== "local" ? sha : undefined;
  return {
    runId: check.runId,
    repo: check.repo,
    image: check.image,
    status: ans.status === "pass" ? "pass" : "fail",
    finishedAt: new Date().toISOString(),
    failedStep: nonEmpty(ans.failedStep),
    cause: nonEmpty(ans.cause),
    fixKind: nonEmpty(ans.fixKind),
    fingerprint: nonEmpty(ans.fingerprint),
    confident: parseConfident(ans.confident),
    summary: nonEmpty(ans.summary),
    mentor: nonEmpty(ans.mentor),
    findings: extractFindings(nodes.plan?.content?.findings),
    durationMs,
    resumed,
    commit,
    ready: nonEmpty(nodes.attempt?.content?.ready),
    database: nonEmpty(nodes.attempt?.content?.database),
  };
}

function recordOutcome(check: RepoCheck, result: CheckResult, deps: ToolDeps): void {
  if (result.status === "error") {
    deps.event("ERROR", check.repo, null, result.summary ?? "The check itself failed");
    return;
  }
  saveJson(resultPath(check.runId), result);
  const shortImage = check.image.split("/").pop() || check.image;
  const msg = result.status === "pass"
    ? `pass on ${shortImage}`
    : `${result.cause ? `fail: ${result.cause}` : "fail"} on ${shortImage}`;
  deps.event("RESULT", check.repo, null, msg, result);
}

export async function runRepoCheck(check: RepoCheck, deps: ToolDeps): Promise<CheckResult> {
  // Replay finished tool calls on resume instead of running them again.
  process.env.OMEGA_TOOL_JOURNAL_DIR ||= path.join(workDir, "journal");
  const startTime = Date.now();
  const cpFile = checkpointPath(check.runId);
  fs.mkdirSync(path.dirname(cpFile), { recursive: true });

  const saved = loadResumableCheckpoint(cpFile);
  let lastCp: any = saved;
  const runner = buildRunner(deps, (cp) => {
    lastCp = cp;
    saveJson(cpFile, cp);
  });

  const workflow = checkWorkflow();
  const input = {
    input: {
      owner: check.owner,
      repo: check.repo,
      image: check.image,
      runId: check.runId,
    },
  };

  const resumed = saved !== null;
  let out: any;
  try {
    if (saved) {
      logResume(saved, check, deps);
      out = await runner.resume(workflow as any, input as any, { checkpoint: saved } as any);
    } else {
      out = await runner.run(workflow as any, input as any);
    }
  } catch (err: any) {
    out = { status: "error", error: err?.message ?? String(err) };
  }

  const result = buildResult(check, out, lastCp, Date.now() - startTime, resumed);
  recordOutcome(check, result, deps);
  return result;
}
