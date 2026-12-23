// What types the fix flow shares across steps and ops.
import type { FactOps } from "../facts.js";
import type { RunTirionFixOptions, RunTirionFixResult } from "../worker.js";
import type { RunOpts, RunResult } from "../podman.js";
import type { CheckResult } from "../runner.js";

export interface Issue {
  key: string;
  rule: string;
  severity: string;
  type: string;
  message: string;
  file: string;
  line?: number;
  effortMin?: number;
}

export interface PullRequest {
  number: number;
  url: string;
}

export interface FixOps extends FactOps {
  sh: (cmd: string, args: string[], cwd?: string) => { code: number; out: string };
  tirion: (o: RunTirionFixOptions) => Promise<RunTirionFixResult>;
  run: (o: RunOpts) => Promise<RunResult>;
  gate: (project: string, pr: number, sha: string) => Promise<string>;
  issues?: (project: string, pr: number) => Promise<Issue[]>;
  openIssues?: (project: string) => Promise<Issue[]>;
  sleep: (ms: number) => Promise<void>;
}

export interface Redo {
  sha: string;
  by: "guard" | "new hires" | "sonarqube";
  feedback: string;
  progress: boolean;
}

export interface JobState {
  fp: string;
  nightId: string;
  owner: string;
  branch: string;
  failure: CheckResult;
  ticket?: Issue;
  defaultBranch: string;
  baseSha: string;
  redos: Redo[];
  left: number;
  seen: string[];
  receipts: Record<string, unknown>;
  proven?: {
    sha: string;
    proofs: string[];
    provenOn: string[];
    ms?: number;
  };
  pr?: PullRequest;
}

export interface Job {
  state: JobState;
  base: string;
  dir: string;
  ops: FixOps;
  log: (kind: string, msg: string, data?: unknown) => void;
}

export interface Answer {
  next: "go" | "retry" | "stop";
}

export class Pause extends Error {}
