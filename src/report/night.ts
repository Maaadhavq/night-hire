// Reads tonight's check results, fix records, and log to produce a Night summary.
import fs from "node:fs";
import path from "node:path";
import { versionName } from "./words.js";

export interface FixRecord {
  fingerprint: string;
  repo: string;
  status?: string;
  title?: string;
  reason?: string;
  gate?: string;
  provenOn?: string[];
  pr?: {
    number: number;
    url: string;
  };
  ticket?: {
    message: string;
    rule: string;
    file: string;
    line?: number;
  };
}

export interface Check {
  version: string;
  result: any;
  fix?: FixRecord;
}

export interface Project {
  repo: string;
  state: "works" | "fixed" | "waiting" | "needs you";
  checks: Check[];
}

export interface NightEvent {
  seq: number;
  ts: string;
  kind: string;
  repo: string | null;
  step?: string | null;
  msg: string;
  data?: any;
  prev?: string;
}

export interface Night {
  nightId: string;
  startedAt: number;
  endedAt: number;
  running: boolean;
  firstDays: number;
  slowest: { repo: string; ms: number } | null;
  projects: Project[];
  tickets: FixRecord[];
  secrets: { repo: string; places: string[] }[];
  kills: number[];
  restarts: number;
  resumed: NightEvent[];
  events: NightEvent[];
  tirionSessions: number;
  mentorAnswers: number;
}

export function pullRequestOf(check: Check): { number: number; url: string } | undefined {
  return check.fix?.pr ?? check.result?.pr;
}

export function isFixed(check: Check): boolean {
  const pr = pullRequestOf(check);
  const status = check.fix?.status;
  return Boolean(pr) && status !== "needs-you";
}

export function isWaiting(check: Check): boolean {
  const status = check.fix?.status;
  const cause = check.result?.cause;
  return status === "waiting" || cause === "network" || cause === "crew-error";
}

function determineProjectState(checks: Check[]): "works" | "fixed" | "waiting" | "needs you" {
  const failed = checks.filter((c) => c.result?.status !== "pass");
  if (failed.length === 0) {
    const hasNoSetup = checks.some((c) => (c.result?.findings ?? []).some((f: any) => f.kind === "no-setup-steps"));
    if (hasNoSetup) {
      return "needs you";
    }
    return "works";
  }

  const allFixed = failed.every(isFixed);
  if (allFixed) {
    return "fixed";
  }

  const allWaiting = failed.every((c) => isFixed(c) || isWaiting(c));
  if (allWaiting) {
    return "waiting";
  }

  return "needs you";
}

export function readNight({ nightId, runsDir, workDir }: { nightId: string; runsDir: string; workDir: string }): Night {
  const resultsDir = path.join(workDir, "results");
  const rawResults: any[] = [];
  if (fs.existsSync(resultsDir)) {
    for (const f of fs.readdirSync(resultsDir)) {
      if (!f.endsWith(".json")) {
        continue;
      }
      try {
        const filePath = path.join(resultsDir, f);
        const content = fs.readFileSync(filePath, "utf8");
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          rawResults.push(...parsed);
        } else {
          rawResults.push(parsed);
        }
      } catch {
        // a half-written file or torn JSON is skipped
      }
    }
  }
  const results = rawResults.filter((r) => r && typeof r.runId === "string" && r.runId.startsWith(`${nightId}-`));

  const fixesDir = path.join(workDir, "fixes");
  const fixesMap = new Map<string, FixRecord>();
  if (fs.existsSync(fixesDir)) {
    for (const f of fs.readdirSync(fixesDir)) {
      if (!f.endsWith(".json")) {
        continue;
      }
      if (f === `tickets-${nightId}.json`) {
        continue;
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(fixesDir, f), "utf8"));
        if (parsed && parsed.fingerprint) {
          fixesMap.set(parsed.fingerprint, parsed);
        }
      } catch {
        // skipped
      }
    }
  }

  const ticketsMapPath = path.join(fixesDir, `tickets-${nightId}.json`);
  let ticketsMapping: Record<string, string> = {};
  if (fs.existsSync(ticketsMapPath)) {
    try {
      ticketsMapping = JSON.parse(fs.readFileSync(ticketsMapPath, "utf8"));
    } catch {
      // skipped
    }
  }

  const tickets: FixRecord[] = [];
  for (const [repo, fp] of Object.entries(ticketsMapping)) {
    if (fp && fp !== "none") {
      const fix = fixesMap.get(fp);
      if (fix) {
        tickets.push(fix);
      }
    }
  }

  const eventLogPath = path.join(runsDir, nightId, "events.jsonl");
  const events: NightEvent[] = [];
  if (fs.existsSync(eventLogPath)) {
    const lines = fs.readFileSync(eventLogPath, "utf8").split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      try {
        const ev = JSON.parse(trimmed);
        events.push(ev);
      } catch {
        // torn last line or invalid json is skipped
      }
    }
  }

  let startedAt = 0;
  const startEvent = events.find((e) => e.kind === "START");
  if (startEvent) {
    startedAt = Date.parse(startEvent.ts);
  } else if (events.length > 0) {
    startedAt = Date.parse(events[0].ts);
  } else {
    startedAt = Date.now();
  }

  let endedAt = startedAt;
  const endEvent = events.slice().reverse().find((e) => e.kind === "END");
  const hasEnd = Boolean(endEvent);
  if (endEvent) {
    endedAt = Date.parse(endEvent.ts);
  } else if (events.length > 0) {
    endedAt = Date.parse(events[events.length - 1].ts);
  }
  const running = !hasEnd;

  const firstDays = results.length;
  let slowest: { repo: string; ms: number } | null = null;
  let maxMs = -1;
  for (const r of results) {
    const ms = Number(r.durationMs ?? 0);
    if (ms > maxMs) {
      maxMs = ms;
      slowest = { repo: String(r.repo), ms };
    }
  }
  if (maxMs <= 0 && slowest && slowest.ms === 0 && results.length === 0) {
    slowest = null;
  }

  const repoMap = new Map<string, Map<string, any>>();
  for (const r of results) {
    const repo = String(r.repo);
    if (!repoMap.has(repo)) {
      repoMap.set(repo, new Map());
    }
    const versionMap = repoMap.get(repo)!;
    const version = versionName(r.image);
    const existing = versionMap.get(version);
    if (!existing) {
      versionMap.set(version, r);
    } else {
      const existingTime = existing.finishedAt ? Date.parse(existing.finishedAt) : 0;
      const newTime = r.finishedAt ? Date.parse(r.finishedAt) : 0;
      if (newTime >= existingTime) {
        versionMap.set(version, r);
      }
    }
  }

  const projects: Project[] = [];
  const sortedRepos = [...repoMap.keys()].sort((a, b) => a.localeCompare(b));
  for (const repo of sortedRepos) {
    const versionMap = repoMap.get(repo)!;
    const sortedVersions = [...versionMap.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const checks: Check[] = [];
    for (const v of sortedVersions) {
      const result = versionMap.get(v)!;
      let fix: FixRecord | undefined = undefined;
      if (result.fingerprint && fixesMap.has(result.fingerprint)) {
        fix = fixesMap.get(result.fingerprint);
      }
      checks.push({ version: v, result, fix });
    }
    const state = determineProjectState(checks);
    projects.push({ repo, state, checks });
  }

  const secretsMap = new Map<string, string[]>();
  for (const e of events) {
    if (e.kind === "TICKET" && e.repo && e.data && Array.isArray(e.data.secrets)) {
      const places = e.data.secrets.map((s: any) => `${s.file} line ${s.line}`);
      secretsMap.set(e.repo, places);
    }
  }
  const secrets: { repo: string; places: string[] }[] = [];
  for (const [repo, places] of secretsMap.entries()) {
    secrets.push({ repo, places });
  }

  const kills = events.filter((e) => e.kind === "CHAOS").map((e) => Date.parse(e.ts));
  const restarts = events.filter((e) => e.kind === "RESTART" && e.msg.startsWith("picked up")).length;
  const resumed = events.filter((e) => e.kind === "RESUME");
  const tirionSessions = events.filter((e) => e.kind === "FIX" && (e.msg.startsWith("Tirion is fixing") || e.msg.startsWith("Tirion gets another try"))).length;
  const mentorAnswers = events.filter((e) => e.kind === "STEP" && e.msg.includes("Mentor:")).length;

  return {
    nightId,
    startedAt,
    endedAt,
    running,
    firstDays,
    slowest,
    projects,
    tickets,
    secrets,
    kills,
    restarts,
    resumed,
    events,
    tirionSessions,
    mentorAnswers,
  };
}
