// Handover logic for when a fix cannot be completed by the automated flow.
import { type Job, type Answer, type Redo } from "./types.js";
import { saveRecord, loadRecord, CHECK } from "./records.js";
import { GH } from "../bins.js";
import { sendBack } from "./job.js";

export function handOver(job: Job, reason: string, comment?: string): Answer {
  job.log("FIX", `${job.state.fp} goes to you: ${reason}`);
  saveRecord(job, { status: "needs-you", reason });

  if (process.env.NIGHT_HIRE_DRY_RUN !== "1") {
    const record = loadRecord(job.state.fp);
    const pr = record?.pr || job.state.pr;
    if (pr) {
      const body = comment || `Night Hire checked this pull request again with brand-new new hires, but it did not get all the way through. It is not ready. Please do not merge it yet.`;
      job.ops.sh(GH, ["pr", "comment", pr.number.toString(), "--repo", `${job.state.owner}/${job.state.failure.repo}`, "--body", body]);
      saveRecord(job, { check: CHECK });
    }
  }

  return { next: "stop" };
}

export function tryAgain(job: Job, redo: Omit<Redo, "sha">): Answer {
  const result = sendBack(job, redo);

  const nonSonarRedos = job.state.redos.filter((r) => r.by !== "sonarqube");
  const progressRedos = nonSonarRedos.filter((r) => !r.progress);

  if (nonSonarRedos.length >= 5 || progressRedos.length >= 2) {
    return handOver(job, `none of the ${nonSonarRedos.length} tries got a fresh new hire all the way through`);
  }

  return result;
}
