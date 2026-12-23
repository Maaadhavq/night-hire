// Picks and runs the first SonarQube ticket for a project that passed check setup.
import crypto from "node:crypto";
import path from "node:path";
import { workDir } from "../paths.js";
import { loadJson, saveJson } from "../state.js";
import { forgetFlow, goesOn, runFlow } from "./flow.js";
import { loadRecord } from "./records.js";
import { saveState } from "./job.js";
import { canDesign, fixModels, isResting } from "./models.js";
import type { CheckResult } from "../runner.js";
import type { FixOps, Issue, JobState } from "./types.js";
import type { EventFn } from "../tools.js";

const EXCLUDED_RULES = ["secrets", "docker", "githubactions", "yaml", "kubernetes", "terraform"];

/** Returns true if the rule should be excluded. */
function isExcludedRule(rule: string): boolean {
  const lower = rule.toLowerCase();
  for (const prefix of EXCLUDED_RULES) {
    if (lower.startsWith(`${prefix}:`) || lower.startsWith(prefix)) {
      return true;
    }
  }
  if (lower.includes("security:")) {
    return true;
  }
  return false;
}

const EXCLUDED_FOLDERS = new Set(["test", "tests", "__tests__", "node_modules", "vendor", "dist", "build", "downloads"]);
const EXCLUDED_FILE_PATTERNS = [/^test_/, /_test\./, /\.test\./, /\.spec\./, /\.min\./];

/** Returns true if the file path is part of the project's own running code. */
function isValidFile(filePath: string): boolean {
  const parts = filePath.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (EXCLUDED_FOLDERS.has(parts[i])) {
      return false;
    }
  }
  const fileName = parts[parts.length - 1];
  for (const pattern of EXCLUDED_FILE_PATTERNS) {
    if (pattern.test(fileName)) {
      return false;
    }
  }
  return true;
}

/** Severity rank for sorting tickets. */
function severityRank(sev: string): number {
  switch (sev.toUpperCase()) {
    case "BLOCKER": return 3;
    case "CRITICAL": return 2;
    case "MAJOR": return 1;
    default: return 0;
  }
}

export function pickTicket(issues: Issue[]): Issue | null {
  const candidates = issues.filter((issue) => {
    const sev = (issue.severity || "").toUpperCase();
    if (sev !== "BLOCKER" && sev !== "CRITICAL" && sev !== "MAJOR") return false;
    if (sev === "MAJOR" && issue.type !== "BUG") return false;
    const effort = issue.effortMin ?? 0;
    if (effort > 20) return false;
    if (isExcludedRule(issue.rule)) return false;
    if (!isValidFile(issue.file)) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const rankA = severityRank(a.severity);
    const rankB = severityRank(b.severity);
    if (rankA !== rankB) return rankB - rankA;

    const isBugA = a.type === "BUG" ? 1 : 0;
    const isBugB = b.type === "BUG" ? 1 : 0;
    if (isBugA !== isBugB) return isBugB - isBugA;

    const effortA = a.effortMin ?? 0;
    const effortB = b.effortMin ?? 0;
    return effortA - effortB;
  });

  return candidates[0];
}

export function ticketId(issue: Issue): string {
  const hash = crypto.createHash("sha1").update(`sonar:${issue.key}`).digest("hex");
  return hash.slice(0, 12);
}

export async function tryTicket(
  r: CheckResult,
  ctx: { nightId: string; owner: string; event: EventFn },
  ops: FixOps
): Promise<void> {
  if (r.status !== "pass") return;
  if (!ops.openIssues) return;

  const { nightId, owner, event } = ctx;
  if (!fixModels().some((m) => canDesign(m) && !isResting(nightId, m))) return; // nobody is free who can work out a change
  const repo = r.repo;
  const ticketsFile = path.join(workDir, "fixes", `tickets-${nightId}.json`);
  const ticketsMap = loadJson(ticketsFile, {});

  const log = (kind: string, msg: string, data?: unknown) => {
    event(kind, repo, null, msg, data);
  };

  if (repo in ticketsMap) {
    const existing = ticketsMap[repo];
    if (existing && existing !== "none") {
      if (goesOn(existing, nightId, ops)) {
        await runFlow(existing, ops, event);
      }
    }
    return;
  }

  const issues = await ops.openIssues(`${owner}_${repo}`);
  const secrets = issues.filter((i) => i.rule.startsWith("secrets:"));
  if (secrets.length > 0) {
    const locs = secrets.map((s) => `${s.file} line ${s.line ?? "?"}`).join(", ");
    log("TICKET", `needs you: SonarQube found ${secrets.length} secret(s) in the code (${locs}); change them, then take them out`, { secrets });
  }

  const ticket = pickTicket(issues);
  if (!ticket) {
    ticketsMap[repo] = "none";
    saveJson(ticketsFile, ticketsMap);
    return;
  }

  const tId = ticketId(ticket);
  ticketsMap[repo] = tId;
  saveJson(ticketsFile, ticketsMap);

  const record = loadRecord(tId);
  if (record) {
    if (record.pr) {
      log("TICKET", `the most serious small problem is already in hand (PR #${record.pr.number})`);
    } else {
      log("TICKET", `the most serious small problem is already in hand (${record.status || "in progress"})`);
    }
    return;
  }

  log("TICKET", `first ticket for the new hire: ${ticket.message} (${ticket.rule}, ${ticket.file} line ${ticket.line ?? "?"})`, { issue: ticket });

  forgetFlow(tId);
  const branch = `night-hire/${repo}/${tId}`;
  const failure: CheckResult = {
    ...r,
    status: "fail",
    cause: "sonar-ticket",
    fixKind: "code",
    summary: ticket.message,
    fingerprint: tId,
    failedStep: undefined,
  };
  const state: JobState = {
    fp: tId,
    nightId,
    owner,
    branch,
    failure,
    ticket,
    defaultBranch: "main",
    baseSha: "",
    redos: [],
    left: 0,
    seen: [],
    receipts: {},
  };
  saveState(state);
  await runFlow(tId, ops, event);
}
