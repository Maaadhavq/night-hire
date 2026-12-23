// The pull request: opened once, described by its last proof, never merged.
import { GH } from "../bins.js";
import { CHECK, loadRecord, recordPullRequest, saveRecord } from "./records.js";
import { git, headSha, planAt, saveState, wholeDiff } from "./job.js";
import { shortName } from "./task.js";
import { describeChange } from "./change.js";
import type { Answer, Job, PullRequest } from "./types.js";

const PREFIX = "Night Hire: ";
const MAX_TITLE = 120;

function titleOf(job: Job): string {
  const { ticket } = job.state;
  const raw = ticket
    ? `${PREFIX}${stripTrailingDot(ticket.message)} (${ticket.file})`
    : `${PREFIX}${describeChange(wholeDiff(job))}`;
  return raw.length > MAX_TITLE ? `${raw.slice(0, MAX_TITLE - 3)}...` : raw;
}

function stripTrailingDot(text: string): string {
  return text.endsWith(".") ? text.slice(0, -1) : text;
}

function whatHappened(job: Job): string {
  const { failure, ticket, baseSha } = job.state;
  if (ticket) {
    const where = ticket.line ? `, line ${ticket.line}` : "";
    return `**First ticket:** SonarQube reports in \`${ticket.file}\`${where}: ${ticket.message} (\`${ticket.rule}\`, ${ticket.severity.toLowerCase()})`;
  }
  const step = planAt(job, baseSha).plan.steps.find((s) => s.n === Number(failure.failedStep));
  const detail = failure.cause === "no-setup-steps"
    ? "there was nothing to follow"
    : `setup stopped at step ${failure.failedStep} (\`${step?.command}\`)`;
  return `**What a new hire hit:** following the README in a clean \`${shortName(failure.image)}\` container, ${detail}. ${failure.summary ?? failure.cause}`;
}

function description(job: Job): string {
  const { state } = job;
  const session = loadRecord(state.fp)?.sessionId;
  const who = session ? `, session \`${session}\`` : "";
  const rounds = state.redos.filter((r) => r.by === "sonarqube").length;
  const roundWord = rounds === 1 ? "round" : "rounds";
  const diffStat = git(job, "diff", "--stat", `${state.baseSha}..HEAD`).out.trimEnd();
  const paragraphs = [
    whatHappened(job),
    `**What changed** (by the Tirion coding agent${who}):`,
    `\`\`\`\n${diffStat}\n\`\`\``,
    "**How it was proven:** brand-new new hires followed the README on this branch, each in a fresh container:",
    state.proven?.proofs.join("\n") ?? "",
    rounds > 0
      ? `SonarQube reported problems in an earlier version of this pull request; Tirion repaired them (${rounds} ${roundWord}) and the new hires went through again.`
      : "",
    state.ticket
      ? "The new hires show that the project still sets up and starts; whether the changed lines do what you want is yours to judge."
      : "",
    "A cheat guard checked that no setup step was deleted, no failure was hidden, no package was stubbed and no test was touched.",
    "Opened by Night Hire during the WeMakeDevs Night Shift hackathon. It never merges: please review.",
  ];
  return paragraphs.filter(Boolean).join("\n\n");
}

function parsePrList(out: string): PullRequest[] {
  try {
    const parsed: unknown = JSON.parse(out);
    return Array.isArray(parsed) ? (parsed as PullRequest[]) : [];
  } catch {
    // Non-JSON output means no open pull request was returned.
    return [];
  }
}

function parseCreatedPr(out: string, repo: string): PullRequest | null {
  const prefix = `https://github.com/${repo}/pull/`;
  const start = out.indexOf(prefix);
  if (start === -1) return null;
  const digits = /^\d+/.exec(out.slice(start + prefix.length));
  if (!digits) return null;
  return { number: Number.parseInt(digits[0], 10), url: `${prefix}${digits[0]}` };
}

function upsertPullRequest(job: Job, title: string, body: string): { pr: PullRequest; updated: boolean } {
  const { state, ops, dir } = job;
  const repo = `${state.owner}/${state.failure.repo}`;
  const list = ops.sh(GH, ["pr", "list", "--repo", repo, "--head", state.branch, "--state", "open", "--json", "number,url"], dir);
  const existing = parsePrList(list.out);
  if (existing.length > 0) {
    const pr = existing[0];
    const edit = ops.sh(GH, ["pr", "edit", String(pr.number), "--repo", repo, "--title", title, "--body", body], dir);
    if (edit.code !== 0) throw new Error(`could not edit the PR: ${edit.out.slice(-200)}`);
    return { pr, updated: true };
  }
  const create = ops.sh(GH, ["pr", "create", "--repo", repo, "--head", state.branch, "--base", state.defaultBranch, "--title", title, "--body", body], dir);
  const pr = create.code === 0 ? parseCreatedPr(create.out, repo) : null;
  if (!pr) throw new Error(`could not open the PR: ${create.out.slice(-200)}`);
  return { pr, updated: false };
}

/** Pushes the proven branch and opens or updates its pull request. */
export function openPullRequest(job: Job): Answer {
  const { state, log } = job;
  const { fp, branch } = state;
  const title = titleOf(job);

  if (process.env.NIGHT_HIRE_DRY_RUN === "1") {
    log("FIX", `dry run: fix ${fp} passed the cheat guard and a fresh new hire; not pushing, no PR`);
    saveRecord(job, {
      status: "dry-run-verified",
      check: CHECK,
      provenOn: state.proven?.provenOn,
      verifyMs: state.proven?.ms,
      title,
      proofs: state.proven?.proofs,
    });
    return { next: "stop" };
  }

  // Throw so the workflow stays on this step and retries after a transient failure.
  if (git(job, "push", "-q", "origin", branch).code !== 0) throw new Error("push failed");

  const { pr, updated } = upsertPullRequest(job, title, description(job));
  state.pr = pr;
  saveState(state);
  recordPullRequest(job, pr, title);

  const shortTitle = title.startsWith(PREFIX) ? title.slice(PREFIX.length) : title;
  const msg = updated
    ? `updated ${pr.url} for ${fp}: ${shortTitle} (proven again; the description says how)`
    : `opened ${pr.url} for ${fp}: ${shortTitle}`;
  log("PR", msg, { pr, commit: headSha(job) });
  return { next: "go" };
}
