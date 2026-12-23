// Runs and resumes automated fixes for repository setup failures.
import { spawnSync } from "node:child_process";
import { runTirionFix } from "./worker.js";
import { runInContainer } from "./podman.js";
import { gateOf, issuesOf, openIssuesOf } from "./fix/sonarqube.js";
import { goesOn, runFlow, forgetFlow } from "./fix/flow.js";
import { claim } from "./fix/records.js";
import { tryTicket } from "./fix/ticket.js";
import { saveState } from "./fix/job.js";
import type { CheckResult } from "./runner.js";
import type { EventFn } from "./tools.js";
import type { FixOps, JobState } from "./fix/types.js";

export type { FixOps } from "./fix/types.js";
export { fixTask, stepCheck } from "./fix/task.js";
export { describeChange } from "./fix/change.js";
export { dailyQuotaUsedUp, fixModels, overloaded, perMinuteWait, tirionBudget } from "./fix/models.js";
export { networkHiccup } from "./fix/hires.js";
/** After a check that passed: the new hire's first ticket. */
export async function giveTicket(r: CheckResult, ctx: { nightId: string; event: EventFn; owner: string }, ops = defaultOps): Promise<void> {
  await tryTicket(r, ctx, ops);
}

export const defaultOps: FixOps = {
  sh: (cmd, args, cwd) => {
    const r = spawnSync(cmd, args, {
      cwd,
      encoding: "utf8",
      timeout: 300_000,
      env: { ...process.env, GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "" }
    });
    return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  },
  tirion: runTirionFix,
  run: runInContainer,
  gate: gateOf,
  issues: issuesOf,
  openIssues: openIssuesOf,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function tryFix(
  r: CheckResult,
  ctx: { nightId: string; event: EventFn; owner: string },
  ops = defaultOps
): Promise<void> {
  if (r.status !== "fail") return;
  if (!r.fingerprint || !r.confident) return;
  if (r.fixKind !== "doc" && r.fixKind !== "code") return;

  const { nightId, event, owner } = ctx;

  const log = (kind: string, msg: string) => {
    event(kind, r.repo, null, msg);
  };

  if (goesOn(r.fingerprint, nightId, ops)) {
    await runFlow(r.fingerprint, ops, event);
    return;
  }

  const claimRes = claim(r, nightId, log);
  if (!claimRes) return;
  const { fp: claimFp, record } = claimRes;

  if (record?.pr) {
    log("VERIFY", `PR #${record.pr.number} was proven with an older, weaker check: brand-new new hires try it again`);
  }

  forgetFlow(claimFp);

  const branch = record?.branch || `night-hire/${r.repo}/${claimFp}`;
  const state: JobState = {
    fp: claimFp,
    nightId,
    owner,
    branch,
    failure: r,
    defaultBranch: "main",
    baseSha: "",
    redos: [],
    left: 0,
    seen: [],
    receipts: {},
    pr: record?.pr ?? undefined,
  };
  saveState(state);

  await runFlow(claimFp, ops, event);
}
