// Omega workflow for code/doc fix execution and verification with checkpoints.
import fs from "node:fs";
import path from "node:path";
import {
  defineWorkflow,
  inputStep,
  toolStep,
  outputStep,
  workflowEdge,
  workflowLoopEdge,
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  ProviderRegistry,
  echoModel,
  tool,
} from "@future-agi/omega-core";
import { workDir } from "../paths.js";
import { saveJson, loadJson } from "../state.js";
import { type FixOps, type Answer, Pause } from "./types.js";
import type { EventFn } from "../tools.js";
import { openJob, takeBranch, loadState, jobDir } from "./job.js";
import { tirionTurn } from "./tirion.js";
import { guardFix } from "./gatekeeper.js";
import { newHires } from "./hires.js";
import { openPullRequest } from "./pull-request.js";
import { readSonarQube } from "./sonarqube.js";
import { GIT } from "../bins.js";

interface StepConfig {
  name: string;
  desc: string;
  fn: (job: any) => Promise<Answer> | Answer;
  maxPasses?: number;
}

const STEPS: StepConfig[] = [
  { name: "branch", desc: "Shift Lead: a fresh clone on the fix's own branch.", fn: takeBranch },
  { name: "tirion", desc: "Fixer: one headless Tirion session edits the branch; the crew commits it.", fn: tirionTurn },
  { name: "guard", desc: "Gatekeeper: refuses cheats and careless edits.", fn: guardFix, maxPasses: 6 },
  { name: "new_hires", desc: "New Hires: brand-new containers follow the README on the fixed branch, on every version.", fn: newHires, maxPasses: 6 },
  { name: "pull_request", desc: "Gatekeeper: pushes the branch and opens or updates its pull request; never merges.", fn: openPullRequest },
  { name: "sonarqube", desc: "Gatekeeper: reads SonarQube's gate and findings on the pull request.", fn: readSonarQube, maxPasses: 4 },
];

export function fixWorkflow() {
  const steps: any[] = [inputStep()];
  const edges: any[] = [];

  edges.push(workflowEdge("input", "branch", { id: "input-to-branch" } as any));

  for (let i = 0; i < STEPS.length; i++) {
    const s = STEPS[i];
    steps.push(toolStep(s.name, s.name, {
      arguments: { fp: "{{input.fp}}" },
    }));

    const nextStep = i < STEPS.length - 1 ? STEPS[i + 1].name : "out";

    edges.push(workflowEdge(s.name, nextStep, {
      id: `${s.name}-go`,
      kind: "branch",
      condition: { path: "output.content.next", equals: "go" },
    } as any));

    edges.push(workflowEdge(s.name, "out", {
      id: `${s.name}-stop`,
      kind: "branch",
      condition: { path: "output.content.next", equals: "stop" },
    } as any));

    if (s.maxPasses !== undefined) {
      edges.push(workflowLoopEdge(s.name, "tirion", {
        id: `${s.name}-loop`,
        until: { path: "output.content.again", equals: "no" },
        maxPasses: s.maxPasses,
      } as any));
    }
  }

  steps.push(outputStep("out", { input: { fp: "{{input.fp}}" } }));

  const wf = defineWorkflow({
    id: "night-hire-fix",
    name: "Night Hire Fix Flow",
    description: "Omega workflow to fix code/doc and run verification",
    steps,
    edges,
    outputNodeId: "out",
  } as any);

  return wf.workflow ?? wf;
}

export function fixTools(ops: FixOps, event: EventFn) {
  return STEPS.map((s) => {
    return tool({
      name: s.name,
      description: s.desc,
      inputSchema: {
        type: "object",
        properties: {
          fp: { type: "string" },
        },
        required: ["fp"],
      } as any,
      annotations: { idempotent: true },
      execute: async ({ fp }: { fp: string }) => {
        const job = openJob(fp, ops, event);
        try {
          const ans = await s.fn(job);
          return { next: ans.next, again: ans.next === "retry" ? "yes" : "no" };
        } catch (err: any) {
          if (err instanceof Pause) {
            throw err;
          }
          const msg = String(err?.message || err).slice(0, 300);
          job.log("ERROR", `fix ${fp}, step ${s.name}: ${msg}`);
          throw err;
        }
      },
    } as any);
  });
}

export function checkpointFile(fp: string): string {
  return path.join(jobDir(fp), "checkpoint.json");
}

export function unfinished(fp: string): any {
  const cpFile = checkpointFile(fp);
  if (!fs.existsSync(cpFile)) return null;
  const cp = loadJson(cpFile, null);
  if (cp && Array.isArray(cp.completedNodeIds) && !cp.completedNodeIds.includes("out")) {
    return cp;
  }
  return null;
}

export function forgetFlow(fp: string) {
  const cpFile = checkpointFile(fp);
  if (fs.existsSync(cpFile)) {
    fs.unlinkSync(cpFile);
  }
}

export function goesOn(fp: string, nightId: string, ops: FixOps): boolean {
  const state = loadState(fp);
  if (!state) return false;
  if (state.nightId !== nightId || !unfinished(fp)) return false;

  if (!state.baseSha) return true;

  try {
    const repo = state.failure?.repo;
    if (!repo) return true;
    const url = `https://github.com/${state.owner}/${repo}`;
    const res = ops.sh(GIT, ["ls-remote", url, "HEAD"]);
    if (res.code !== 0) return true;
    const sha = res.out.split(/\s+/)[0];
    if (!sha) return true;
    return sha === state.baseSha;
  } catch (err) {
    return true;
  }
}

export async function runFlow(fp: string, ops: FixOps, event: EventFn): Promise<void> {
  process.env.OMEGA_TOOL_JOURNAL_DIR ||= path.join(workDir, "journal");
  const cpFile = checkpointFile(fp);
  fs.mkdirSync(path.dirname(cpFile), { recursive: true });

  const tools = new ToolRegistry();
  for (const t of fixTools(ops, event)) tools.register(t as any);
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(echoModel()) } as any);

  const runner = new AgentWorkflowRunner({
    runtime,
    durability: "sync",
    onCheckpoint: (cp: unknown) => saveJson(cpFile, cp),
    maxSupersteps: 200,
  } as any);

  const workflow = fixWorkflow();
  const input = { input: { fp } };

  const saved = unfinished(fp);
  if (saved) {
    const done = Array.from(new Set((saved.completedNodeIds || []).filter((id: string) => id !== "input" && id !== "out")));
    const job = openJob(fp, ops, event);
    if (done.length > 0) {
      const lastStep = done[done.length - 1];
      job.log("RESUME", `continued the fix ${fp} after "${lastStep}"; skipped ${done.length} finished step(s): ${done.join(", ")}`);
    } else {
      job.log("RESUME", `continued the fix ${fp} after "start"; skipped 0 finished step(s): none`);
    }
    await runner.resume(workflow, input as any, { checkpoint: saved } as any);
  } else {
    await runner.run(workflow, input as any);
  }
}
