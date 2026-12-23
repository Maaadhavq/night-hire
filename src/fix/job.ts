// One fix on disk: its branch, its receipts, and which of Tirion's turns made a commit.
import fs from "node:fs";
import path from "node:path";
import { workDir } from "../paths.js";
import { loadJson, saveJson } from "../state.js";
import { GIT } from "../bins.js";
import { README_NAMES, ENV_EXAMPLES, langOf, planSteps } from "../tools.js";
import { postgresFor } from "../readme.js";
import type { FixOps, Job, JobState, Redo, Answer } from "./types.js";
import type { EventFn } from "../tools.js";

export function jobDir(fp: string): string {
  return path.join(workDir, "fixes", fp);
}

export function loadState(fp: string): JobState | null {
  return loadJson(path.join(jobDir(fp), "job.json"), null);
}

export function saveState(state: JobState) {
  saveJson(path.join(jobDir(state.fp), "job.json"), state);
}

export function openJob(fp: string, ops: FixOps, event: EventFn): Job {
  const state = loadState(fp);
  if (!state) {
    throw new Error(`fix ${fp} has no saved state`);
  }
  const base = jobDir(fp);
  const dir = path.join(base, "repo");
  const log = (kind: string, msg: string, data?: unknown) => {
    event(kind, state.failure.repo, null, msg, data);
  };
  return { state, base, dir, ops, log };
}

export async function once<T>(job: Job, name: string, work: () => Promise<T>): Promise<T> {
  if (job.state.receipts && Object.hasOwn(job.state.receipts, name)) {
    return job.state.receipts[name] as T;
  }
  const res = await work();
  if (!job.state.receipts) {
    job.state.receipts = {};
  }
  job.state.receipts[name] = res;
  saveState(job.state);
  return res;
}

export function git(job: Job, ...args: string[]) {
  return job.ops.sh(GIT, args, job.dir);
}

export function headSha(job: Job): string {
  const r = git(job, "rev-parse", "HEAD");
  return r.out.trim();
}

export function wholeDiff(job: Job): string {
  const baseSha = job.state.baseSha;
  const r = git(job, "diff", `${baseSha}..HEAD`);
  return r.out;
}

export function filesAt(job: Job, rev: string): string[] {
  const r = git(job, "ls-tree", "--name-only", rev);
  if (r.code !== 0) return [];
  return r.out.split("\n").map((s) => s.trim()).filter(Boolean);
}

export function fileAt(job: Job, rev: string, name: string): string {
  const r = git(job, "show", `${rev}:${name}`);
  if (r.code !== 0) return "";
  return r.out;
}

export function readmeAt(job: Job, rev: string): string {
  for (const name of README_NAMES) {
    const content = fileAt(job, rev, name);
    if (content !== "") {
      return content;
    }
  }
  return "";
}

export function planAt(job: Job, rev: string) {
  const readme = readmeAt(job, rev);
  const files = filesAt(job, rev);
  const lang = langOf(job.state.failure.image);
  const plan = planSteps(readme, files, lang);
  let envText = "";
  for (const envFile of ENV_EXAMPLES) {
    const text = fileAt(job, rev, envFile);
    if (text !== "") {
      envText = text;
      break;
    }
  }
  const database = postgresFor(readme, envText);
  return { plan, database };
}

export function lastTurn(job: Job): number {
  const r = git(job, "log", "-1", "--format=%B");
  if (r.code !== 0) return 0;
  const msg = r.out;
  const taskRegex = new RegExp(`Night-Hire-Task:\\s*${job.state.fp}\\b`, "m");
  if (!taskRegex.test(msg)) {
    return 0;
  }
  const attemptMatch = msg.match(/Attempt:\s*(\d+)/);
  if (attemptMatch) {
    return Number.parseInt(attemptMatch[1], 10);
  }
  return 1;
}

export function sendBack(job: Job, redo: Omit<Redo, "sha">): Answer {
  const sha = headSha(job);
  if (!job.state.redos) {
    job.state.redos = [];
  }
  const already = job.state.redos.some((r) => r.sha === sha);
  if (!already) {
    job.state.redos.push({ sha, ...redo });
    saveState(job.state);
  }
  return { next: "retry" };
}

export function takeBranch(job: Job): Answer {
  fs.rmSync(job.dir, { recursive: true, force: true });
  const url = `https://github.com/${job.state.owner}/${job.state.failure.repo}`;
  const r = job.ops.sh(GIT, ["clone", "-q", url, job.dir], job.base);
  if (r.code !== 0) {
    throw new Error("clone failed");
  }
  const refRes = git(job, "symbolic-ref", "--short", "HEAD");
  job.state.defaultBranch = refRes.code === 0 ? refRes.out.trim() : "main";
  job.state.baseSha = headSha(job);

  const lsRes = git(job, "ls-remote", "--heads", "origin", job.state.branch);
  if (lsRes.code === 0 && lsRes.out.trim() !== "") {
    git(job, "checkout", "-q", "-B", job.state.branch, `origin/${job.state.branch}`);
  } else {
    git(job, "checkout", "-q", "-b", job.state.branch);
  }

  const { plan } = planAt(job, job.state.baseSha);
  const totalSteps = plan.steps.length;
  const failedStepNum = job.state.failure.failedStep ? Number.parseInt(job.state.failure.failedStep, 10) : 0;
  job.state.left = Math.max(0, totalSteps - failedStepNum);
  job.state.seen = [`${job.state.failure.cause}|${job.state.failure.summary}`];

  saveState(job.state);
  return { next: "go" };
}
