// Brand-new new hires prove the fix on every supported Python or Node version.
import fs from "node:fs";
import path from "node:path";
import type { Job, Answer } from "./types.js";
import { Pause } from "./types.js";
import type { RunResult } from "../podman.js";
import type { Plan } from "../tools.js";
import type { Diagnosis } from "../diagnose.js";
import { GIT } from "../bins.js";
import { diagnose } from "../diagnose.js";
import { headSha, planAt, saveState, git } from "./job.js";
import { handOver, tryAgain } from "./handover.js";
import { once } from "./job.js";
import { pickImages, outcome } from "../podman.js";
import { langOf, ATTEMPT_SEC, attemptWords, planScript } from "../tools.js";
import { lastResult } from "../shift.js";
import { ADVICE, shortName } from "./task.js";
import { lookUp } from "./tirion.js";

const tagOf = (image: string) => (image.split(":").pop() ?? "").replace("-slim", "");
const seconds = (run: RunResult) => `${Math.round(run.durationMs / 1000)} s`;
const stepsLeft = (plan: Plan, step: number) => plan.steps.length - step;

/** Whether a run failure was caused by a network problem. */
export function networkHiccup(repo: string, run: RunResult): boolean {
  const d = diagnose({
    repo,
    step: String(run.lastStep),
    stdoutTail: run.stdoutTail,
    stderrTail: run.stderrTail,
    errors: run.errors ?? "",
    timedOut: run.timedOut || run.exitCode === 124,
  });
  return d.cause === "network";
}

async function newHire(job: Job, rev: string, image: string): Promise<{ run: RunResult; plan: Plan }> {
  const { plan, database } = planAt(job, rev);
  const copy = path.join(job.base, "verify");
  const revArg = rev === "HEAD" ? headSha(job) : rev;
  const shortSha = revArg.slice(0, 7);
  const tag = tagOf(image);
  const go = async (suffix: string) => {
    fs.rmSync(copy, { recursive: true, force: true });
    job.ops.sh(GIT, ["clone", "-q", job.dir, copy]);
    job.ops.sh(GIT, ["-C", copy, "checkout", "-q", "--detach", revArg]);
    return job.ops.run({
      image,
      runId: `verify-${job.state.fp}-${shortSha}-${tag}${suffix}`,
      repoDir: copy,
      script: planScript(plan),
      timeoutSec: ATTEMPT_SEC,
      database,
    });
  };
  let run = await go("");
  if (!outcome(run).ok && networkHiccup(job.state.failure.repo, run)) {
    job.log("VERIFY", `the new hire on ${shortName(image)} hit a network hiccup; trying once more in a minute`);
    await job.ops.sleep(60_000);
    run = await go("-retry");
    if (!outcome(run).ok && networkHiccup(job.state.failure.repo, run)) {
      job.log("VERIFY", `the network is too slow to check fix ${job.state.fp} now; it is tried again with this repo's next check`);
      throw new Pause();
    }
  }
  return { run, plan };
}

async function withoutFix(job: Job, image: string): Promise<{ ok: boolean; left: number }> {
  const before = planAt(job, job.state.baseSha).plan;
  const known = lastResult(job.state.nightId, job.state.failure.repo, tagOf(image));
  if (known?.commit && job.state.baseSha.startsWith(known.commit) && known.status !== "error" && known.cause !== "network") {
    return { ok: known.status === "pass", left: stepsLeft(before, Number(known.failedStep ?? 0)) };
  }
  const { run, plan } = await newHire(job, job.state.baseSha, image);
  const ok = outcome(run).ok;
  job.log("VERIFY", `without the fix, a new hire on ${shortName(image)}: ${attemptWords(run)}`);
  return { ok, left: stepsLeft(plan, run.lastStep) };
}

async function feedbackFor(job: Job, plan: Plan, run: RunResult, d: Diagnosis, opening: string): Promise<string> {
  const command = plan.steps.find((s) => s.n === run.lastStep)?.command;
  const output = `${run.errors ?? ""}\n${run.stdoutTail}\n${run.stderrTail}`;
  const facts = await lookUp(job, plan, d.cause, output);
  return [
    opening,
    `They stopped at setup step ${run.lastStep}${command ? `, \`${command}\`` : ""}. Diagnosis: ${d.cause}. ${d.summary}`,
    ADVICE[d.cause] ?? "",
    facts.length ? `Facts, checked just now: ${facts.join("; ")}. Use them.` : "",
    run.errors ? `The errors in their output, most frequent first:\n${run.errors}` : "",
    `The end of their output:\n${run.stdoutTail.slice(-900)}\n${run.stderrTail.slice(-900)}`,
    `Your change so far, already in the files:\n${git(job, "diff", `${job.state.baseSha}..HEAD`).out.slice(0, 1800)}`,
  ].filter(Boolean).join("\n\n");
}

/** Brand-new new hires prove the fix on every version. */
export async function newHires(job: Job): Promise<Answer> {
  const sha = headSha(job);
  const failureImage = job.state.failure.image;
  const otherImages = pickImages(langOf(failureImage)).filter((i) => i !== failureImage);
  const images = [failureImage, ...otherImages];

  const proofs: string[] = [];
  const provenOn: string[] = [];
  let firstSuccessMs: number | undefined;

  for (const image of images) {
    const tag = tagOf(image);
    const { run, plan } = await once(job, `new hire on ${shortName(image)} at ${sha.slice(0, 7)}`, async () => {
      const res = await newHire(job, "HEAD", image);
      job.log("VERIFY", `second new hire on ${shortName(image)}: ${attemptWords(res.run)} in ${seconds(res.run)}`);
      return res;
    });

    if (outcome(run).ok) {
      firstSuccessMs ??= run.durationMs;
      provenOn.push(image);
      proofs.push(`- \`${shortName(image)}\`: ${attemptWords(run)}, in ${seconds(run)}`);
      continue;
    }

    const d = diagnose({
      repo: job.state.failure.repo,
      step: String(run.lastStep),
      stdoutTail: run.stdoutTail,
      stderrTail: run.stderrTail,
      errors: run.errors ?? "",
      timedOut: run.timedOut || run.exitCode === 124,
    });

    const left = stepsLeft(plan, run.lastStep);

    if (image !== failureImage) {
      const old = await withoutFix(job, image);
      if (!old.ok && left <= old.left) {
        job.log("VERIFY", `${shortName(image)} also stops there without the fix, so the fix isn't to blame: ${d.summary}`);
        proofs.push(`- \`${shortName(image)}\`: still stops at step ${run.lastStep}, as it does without this change. ${d.summary}`);
        continue;
      }
      return tryAgain(job, {
        by: "new hires",
        progress: false,
        feedback: await feedbackFor(job, plan, run, d, `Your change fixed ${shortName(failureImage)} but broke ${shortName(image)}, which got further before. Find a change that works on both.`),
      });
    }

    const problem = `${d.cause}|${d.summary}`;
    const seenSet = new Set(job.state.seen);
    const progress = left < job.state.left || (left === job.state.left && !seenSet.has(problem));
    job.state.left = Math.min(job.state.left, left);
    if (!seenSet.has(problem)) {
      job.state.seen.push(problem);
    }
    saveState(job.state);

    if (progress && d.fixKind === "needs-you" && d.confident) {
      job.log("FIX", `the fix for ${job.state.fp} works, but the next problem needs you: ${d.summary}`);
      return handOver(job, "the next problem needs a person");
    }

    const opening = job.state.ticket
      ? "Your change broke the setup: before it, a brand-new new hire got all the way through. Solve the problem without breaking that."
      : progress
      ? "Your change worked for the first problem: keep it. Another brand-new new hire got past it and hit the next problem. Fix that one too."
      : "Another brand-new new hire tried your change and it did not help. Try a different fix.";

    return tryAgain(job, {
      by: "new hires",
      progress,
      feedback: await feedbackFor(job, plan, run, d, opening),
    });
  }

  job.state.proven = {
    sha,
    proofs,
    provenOn,
    ms: firstSuccessMs,
  };
  saveState(job.state);
  return { next: "go" };
}
