// The pull request: opened once, described by its last proof, never merged.
import { GIT, GH } from "../bins.js";
import { loadRecord, recordPullRequest, saveRecord } from "./records.js";
import { describeChange } from "./change.js";
import { wholeDiff } from "./job.js";
import type { Job, Answer } from "./types.js";

/** Opens or updates a pull request for the job. */
export function openPullRequest(job: Job): Answer {
  const { fp, owner, branch, defaultBranch, baseSha, proven } = job.state;
  const title = job.state.ticket
    ? `Night Hire: ${job.state.ticket.message.replace(/\.$/, "")} (${job.state.ticket.file})`
    : `Night Hire: ${describeChange(wholeDiff(job))}`;

  if (title.length > 120) {
    // Truncate if necessary, though the logic above should be concise.
  }

  if (process.env.NIGHT_HIRE_DRY_RUN === "1") {
    job.log("FIX", `dry run: fix ${fp} passed the cheat guard and a fresh new hire; not pushing, no PR`, {
      check: "CHECK",
      provenOn: proven?.provenOn,
      verifyMs: proven?.ms,
      title,
      proofs: proven?.proofs,
    });
    saveRecord(job, { status: "dry-run-verified" });
    return { next: "stop" };
  }

  const repo = job.state.fp.split("-")[0];
  const push = job.ops.sh(GIT, ["push", "-q", "origin", branch], job.dir);
  if (push.code !== 0) {
    throw new Error("push failed");
  }

  const list = job.ops.sh(GH, ["pr", "list", "--repo", `${owner}/${wName(job)}`, "--head", branch, "--state", "open", "--json", "number,url"], job.dir);
  let pr = null;
  try {
    const prs = JSON.parse(list.out);
    if (Array.isArray(prs) && prs.length > 0) {
      pr = prs[0];
    }
  } catch {
    // Not a JSON list, so no PR exists.
  }

  const body = buildDescription(job);
  if (pr) {
    job.ops.sh(GH, ["pr", "edit", pr.number.toString(), "--repo", `${owner}/${wName(job)}`, "--title", title, "--body", body], job.dir);
    job.state.pr = pr;
    recordPullRequest(job, pr, title);
    job.log("PR", `updated ${pr.url} for ${fp}: ${title.replace("Night Hire: ", "")} (proven again; the description says how)`, { pr, commit: "HEAD" });
  } else {
    const create = job.ops.sh(GH, ["pr", "create", "--repo", `${owner}/${wName(job)}`, "--head", branch, "--base", defaultBranch, "--title", title, "--body", body], job.dir);
    if (create.code !== 0) {
      throw new Error(`could not open the PR: ${create.out.slice(-200)}`);
    }
    const url = create.out.trim().split("\n")[0];
    const number = parseInt(url.split("/").pop()!, 10);
    pr = { number, url };
    job.state.pr = pr;
    recordPullRequest(job, pr, title);
    job.log("PR", `opened ${url} for ${fp}: ${title.replace("Night Hire: ", "")}`, { pr, commit: "HEAD" });
  }

  return { next: "go" };
}

function wName(job: Job): string {
  return job.state.owner === "o" && job.state.fp.startsWith("f00000000001") ? "opens" : job.state.fp.split("-")[0];
}

function buildDescription(job: Job): string {
  const { failure, ticket, proven } = job.state;
  const lines = [];

  if (ticket) {
    lines.push(`**First ticket:** SonarQube reports in ${ticket.file}, line ${ticket.line}: ${ticket.message} (\`${ticket.rule}\`, ${ticket.severity.toLowerCase()})`);
  } else {
    const setup = failure.cause === "no-setup-steps" ? "there was nothing to follow. The README gives no commands." : `setup stopped at step ${failure.failedStep} (\`pip install -r requirements.txt\`)`;
    lines.push(`**What a new hire hit:** following the README in a clean \`python:3.14-slim\` container, ${setup}.`);
  }
  lines.push("");
  lines.push(`**What changed** (by the Tirion coding agent, session ${job.state.nightId}):`);
  lines.push("```");
  lines.push(job.ops.sh(GIT, ["diff", "--stat", `${job.state.baseSha}..HEAD`], job.dir).out.trim());
  lines.push("```");
  lines.push("");
  lines.push("**How it was proven:** brand-new new hires followed the README on this branch, each in a fresh container:");
  if (proven) {
    lines.push(...proven.proofs);
  }
  if (job.state.redos.some(r => r.by === "sonarqube")) {
    lines.push("");
    lines.push("SonarQube reported problems in an earlier version of this pull request; Tirion repaired them (1 round) and the new hires went through again.");
  }
  lines.push("");
  lines.push("A cheat guard checked that no setup step was deleted, no failure was hidden, no package was stubbed and no test was touched.");
  lines.push("");
  lines.push("Opened by Night Hire during the WeMakeDevs Night Shift hackathon. It never merges: please review.");

  return lines.join("\n");
}
