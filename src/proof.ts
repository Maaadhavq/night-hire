// Reads night logs and builds proof of whether finished work was ever done twice.
import fs from "node:fs";

export interface LogEvent {
  kind: string;
  repo: string | null;
  step: string | null;
  msg: string;
  data?: unknown;
}

export interface Proof {
  kills: number;
  restarts: number;
  resumed: number;
  checks: number;
  steps: number;
  repeated: string[];
}

function getProject(repo: string | null): string {
  if (!repo) return "";
  let clean = repo;
  if (clean.startsWith("file://")) {
    clean = clean.slice(7);
  }
  clean = clean.replace(/\\/g, "/");
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] || repo;
}

function getStepName(msg: string): string {
  const colonIdx = msg.indexOf(":");
  const onIdx = msg.indexOf(" on ");
  let end = msg.length;
  if (colonIdx !== -1) end = Math.min(end, colonIdx);
  if (onIdx !== -1) end = Math.min(end, onIdx);
  return msg.slice(0, end).trim();
}

function getRunId(data: unknown): string | null {
  if (data && typeof data === "object" && data !== null && "runId" in data && typeof (data as { runId?: unknown }).runId === "string") {
    return (data as { runId: string }).runId;
  }
  return null;
}

export function readEvents(file: string): LogEvent[] {
  if (!fs.existsSync(file)) return [];
  const content = fs.readFileSync(file, "utf8");
  const lines = content.split(/\r?\n/);
  const events: LogEvent[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && typeof parsed.kind === "string" && typeof parsed.msg === "string") {
        events.push(parsed as LogEvent);
      }
    } catch {
      // A line that a kill cut off or failed to parse is left out.
    }
  }
  return events;
}

export function proofOf(events: LogEvent[]): Proof {
  let kills = 0;
  let restarts = 0;
  let resumed = 0;
  let checks = 0;
  let steps = 0;
  const repeated: string[] = [];

  let currentSteps = new Set<string>();
  const finishedRunIds = new Set<string>();

  for (const ev of events) {
    if (ev.kind === "CHAOS") {
      kills++;
    } else if (ev.kind === "RESTART") {
      if (ev.msg.startsWith("picked up")) {
        restarts++;
      }
    } else if (ev.kind === "RESUME") {
      if (!ev.msg.includes("continued the fix")) {
        resumed++;
      }
    } else if (ev.kind === "STEP") {
      steps++;
      const name = getStepName(ev.msg);
      const proj = getProject(ev.repo);
      if (currentSteps.has(name)) {
        repeated.push(`${proj}: "${name}" ran again after it was finished`);
      } else {
        currentSteps.add(name);
      }
    } else if (ev.kind === "RESULT") {
      checks++;
      const runId = getRunId(ev.data);
      if (runId) {
        if (finishedRunIds.has(runId)) {
          repeated.push(`${runId} was checked twice`);
        } else {
          finishedRunIds.add(runId);
        }
      }
      currentSteps.clear();
    } else if (ev.kind === "ERROR") {
      currentSteps.clear();
    }
  }

  return { kills, restarts, resumed, checks, steps, repeated };
}

export function proofWords(proof: Proof): string {
  if (proof.checks === 0) {
    return "No check was finished in this night, so there is nothing to prove.";
  }

  const killStr = `${proof.kills} planned kill${proof.kills === 1 ? "" : "s"}`;
  const restartStr = `${proof.restarts} restart${proof.restarts === 1 ? "" : "s"}`;
  const resumeStr = `${proof.resumed} check${proof.resumed === 1 ? "" : "s"} went on at the step that was cut off`;

  const checkWord = proof.checks === 1 ? "check" : "checks";
  const line1 = `${killStr}, ${restartStr}, ${resumeStr}.`;
  const line2 = `${proof.checks} ${checkWord} with ${proof.steps} steps. Finished work that ran again: ${
    proof.repeated.length === 0 ? "none." : proof.repeated.join("; ") + "."
  }`;

  return `${line1}\n${line2}`;
}
