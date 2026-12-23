// SonarQube's word on a pull request.
import type { Issue, Answer } from "./types.js";
import type { Job } from "./types.js";
import { headSha, sendBack } from "./job.js";
import { handOver } from "./handover.js";
import { saveRecord } from "./records.js";

async function sonar(path: string, query: URLSearchParams): Promise<any> {
  const url = new URL(`https://sonarcloud.io/api/${path}`);
  url.search = query.toString();
  const headers: HeadersInit = {};
  if (process.env.SONAR_TOKEN) {
    headers["Authorization"] = `Bearer ${process.env.SONAR_TOKEN}`;
  }
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20000),
      headers,
    });
    if (!response.ok) return response.status === 404 ? "NONE" : "PENDING";
    return await response.json();
  } catch {
    return null;
  }
}

export async function gateOf(project: string, pr: number, sha: string): Promise<string> {
  const data = await sonar("project_pull_requests/list", new URLSearchParams({ project }));
  if (!data) return "PENDING";
  const prs = data.pullRequests || [];
  const found = prs.find((p: any) => p.key === String(pr));
  if (!found) return "NONE";
  if (found.commit.sha !== sha) return "PENDING";
  return found.status.qualityGateStatus || "PENDING";
}

function toIssue(project: string, i: any): Issue {
  return {
    key: i.key,
    rule: i.rule,
    severity: i.severity,
    type: i.type,
    message: i.message,
    file: i.component.split(":")[0] === project ? i.component.substring(project.length + 1) : i.component,
    line: i.line,
    effortMin: i.effort ? parseEffort(i.effort) : undefined,
  };
}

export async function issuesOf(project: string, pr: number): Promise<Issue[]> {
  const data = await sonar("issues/search", new URLSearchParams({
    componentKeys: project,
    pullRequest: String(pr),
    resolved: "false",
    ps: "100",
  }));
  if (!data || !data.issues) return [];
  return data.issues.map((i: any) => toIssue(project, i));
}

export async function openIssuesOf(project: string): Promise<Issue[]> {
  const [bugs, serious] = await Promise.all([
    sonar("issues/search", new URLSearchParams({ componentKeys: project, resolved: "false", types: "BUG,VULNERABILITY" })),
    sonar("issues/search", new URLSearchParams({ componentKeys: project, resolved: "false", severities: "BLOCKER,CRITICAL" })),
  ]);
  const all = [...(bugs?.issues || []), ...(serious?.issues || [])];
  const unique = new Map<string, any>();
  for (const i of all) unique.set(i.key, i);
  const issues = Array.from(unique.values()).map((i: any) => toIssue(project, i));
  const severityOrder: Record<string, number> = { BLOCKER: 0, CRITICAL: 1, MAJOR: 2, MINOR: 3, INFO: 4 };
  return issues.sort((a, b) => (severityOrder[a.severity] ?? 5) - (severityOrder[b.severity] ?? 5));
}

function parseEffort(effort: string): number {
  const match = /^(?:(\d{1,9})h)?(?:(\d{1,9})min)?/.exec(effort);
  if (!match) return 0;
  const h = Number.parseInt(match[1] || "0", 10);
  const m = Number.parseInt(match[2] || "0", 10);
  return h * 60 + m;
}

export async function readSonarQube(job: Job): Promise<Answer> {
  const project = `${job.state.owner}_${job.state.failure.repo}`;
  const pr = job.state.pr?.number;
  if (!pr) return { next: "go" };

  let gate = "PENDING";
  for (let i = 0; i < 10; i++) {
    await job.ops.sleep(60000);
    gate = await job.ops.gate(project, pr, headSha(job));
    if (gate !== "PENDING" && gate !== "NONE") break;
    if (gate === "NONE" && i >= 2) break;
  }

  const issues = gate === "NONE" ? [] : (await job.ops.issues?.(project, pr) || []);
  
  const msg = gate;
  const issueCount = issues.length;
  const suffix = issueCount > 0 ? `, ${issueCount} new issue${issueCount > 1 ? "s" : ""}` : "";
  job.log("GATE", `SonarQube gate on PR #${pr}: ${msg}${suffix}`, { issues });
  saveRecord(job, { gate, sonarIssues: issueCount });

  if (gate !== "ERROR" && issueCount === 0) return { next: "go" };

  const redos = job.state.redos.filter((r: any) => r.by === "sonarqube");
  if (redos.length < 2) {
    const feedback = [
      gate === "ERROR" ? "SonarQube's quality gate failed on this pull request." : "SonarQube found new problems on this pull request:",
      ...issues.map((i: any) => i.line ? `- ${i.file}, line ${i.line}: ${i.message} (${i.rule}, ${i.severity.toLowerCase()})` : `- ${i.file}: ${i.message} (${i.rule}, ${i.severity.toLowerCase()})`),
      "Repair exactly these in the files, keep the rest of your change, and do not silence the rule (no NOSONAR, no disabled checks)."
    ].join("\n");
    return sendBack(job, { by: "sonarqube", feedback, progress: false });
  }

  if (gate === "ERROR") {
    return handOver(job, "SonarQube's quality gate still fails", `The gate failed on this pull request, Tirion could not repair it, so it is "not ready" and is left for a person.`);
  }

  return { next: "go" };
}
