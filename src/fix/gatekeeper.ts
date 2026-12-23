// Gatekeeper logic to validate fixes before they are proven.
import { type Job, type Answer } from "./types.js";
import { checkFix } from "../guard.js";
import { tryAgain, handOver } from "./handover.js";
import { wholeDiff, fileAt, readmeAt, planAt } from "./job.js";
import { stepCheck, machine } from "./task.js";
import { brokenFile } from "./parses.js";

function getSilencedLine(line: string): string | null {
  const silencingPatterns = [
    "NOSONAR", "# noqa", "eslint-disable", "pylint: disable", "# type: ignore",
    "@ts-ignore", "@ts-nocheck", "@ts-expect-error"
  ];
  const content = line.substring(1).trim();
  for (const pattern of silencingPatterns) {
    if (content.toLowerCase().includes(pattern.toLowerCase())) {
      return content.substring(0, 120);
    }
  }
  return null;
}

export function guardFix(job: Job): Answer {
  const diff = wholeDiff(job);
  const lines = diff.split("\n");

  // 1. Check for silenced checks
  for (const line of lines) {
    if (line.startsWith("+++ b/")) continue;
    if (line.startsWith("+")) {
      const silenced = getSilencedLine(line);
      if (silenced) {
        job.log("GUARD", `rejected ${job.state.fp}: it silences a check: ${silenced}`);
        return tryAgain(job, {
          by: "guard",
          progress: false,
          feedback: `The crew's guard refused the change because this line silences a check instead of fixing the problem: ${silenced}`
        });
      }
    }
  }

  // A new hire can pass although a file is broken: the setup may never load it
  const broken = brokenFile(job);
  if (broken) {
    job.log("GUARD", `rejected ${job.state.fp}: ${broken}`);
    return tryAgain(job, { by: "guard", progress: false, feedback: `The crew's guard refused your change: ${broken}. Read the lines around it and correct exactly that.` });
  }

  // 2. Run checkFix
  const readmeBefore = readmeAt(job, job.state.baseSha);
  const readmeAfter = readmeAt(job, "HEAD");
  const reqsBefore = fileAt(job, job.state.baseSha, "requirements.txt");
  const reqsAfter = fileAt(job, "HEAD", "requirements.txt");

  const guardResult = checkFix({
    diff,
    readmeBefore,
    readmeAfter,
    requirementsBefore: reqsBefore,
    requirementsAfter: reqsAfter
  });

  if (!guardResult.ok) {
    const why = guardResult.violations
      .map((v) => `${v.rule} (${v.detail})`)
      .join("; ")
      .substring(0, 400);

    job.log("GUARD", `rejected ${job.state.fp}: ${why}`);

    if (guardResult.violations.some((v) => !v.soft)) {
      return handOver(job, "cheat guard");
    } else {
      return tryAgain(job, {
        by: "guard",
        progress: false,
        feedback: `The crew's guard refused your change: ${why}. Correct exactly that in the files, and keep the rest of your change.`
      });
    }
  }

  // 3. Step check
  const planBefore = planAt(job, job.state.baseSha);
  const planAfter = planAt(job, "HEAD");
  const stepCheckResult = stepCheck(planBefore.plan.steps.length, planAfter.plan.steps.length);

  if (stepCheckResult) {
    job.log("VERIFY", `rejected ${job.state.fp}: ${stepCheckResult}`);
    return tryAgain(job, {
      by: "guard",
      progress: false,
      feedback: `The crew could not check the change: ${stepCheckResult}. Keep every setup command where a newcomer can copy it: in a fenced bash block, one command per line; the new hire has ${machine(job.state.failure.image)}.`
    });
  }

  return { next: "go" };
}
