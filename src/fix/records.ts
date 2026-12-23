// Which failures the crew takes on, and what it writes down for the morning report.
import fs from "node:fs";
import path from "node:path";
import { workDir, nightDir } from "../paths.js";
import { loadJson, saveJson } from "../state.js";
import { resultPath, type CheckResult } from "../runner.js";
import type { Job, PullRequest } from "./types.js";

export const CHECK = 2;

export function loadRecord(fp: string) {
  return loadJson(path.join(workDir, "fixes", `${fp}.json`), null);
}

export function saveRecord(job: Job, patch: object) {
  const fp = job.state.fp;
  const existing = loadRecord(fp) || {};
  const record = {
    ...existing,
    fingerprint: fp,
    repo: job.state.failure.repo,
    branch: job.state.branch,
    cause: job.state.failure.cause,
    ...(job.state.ticket ? { ticket: job.state.ticket } : {}),
    ...patch,
  };
  saveJson(path.join(workDir, "fixes", `${fp}.json`), record);
  return record;
}

export function countFix(nightId: string | undefined, repo: string, by: number): number {
  const attemptsPath = path.join(workDir, "fixes", `attempts-${nightId}.json`);
  const data = loadJson(attemptsPath, {});
  const current = data[repo] || 0;
  const next = Math.max(0, current + by);
  if (by !== 0) {
    data[repo] = next;
    saveJson(attemptsPath, data);
  }
  return next;
}

export function claim(r: CheckResult, nightId: string | undefined, log: (kind: string, msg: string) => void): { fp: string; record: any } | null {
  const own = r.fingerprint!;
  let foundRecord = loadRecord(own);
  let matchedFp = own;

  if (!foundRecord || foundRecord.repo !== r.repo || foundRecord.ticket) {
    foundRecord = null;
    const fixesDir = path.join(workDir, "fixes");
    if (fs.existsSync(fixesDir)) {
      const files = fs.readdirSync(fixesDir);
      for (const f of files) {
        if (/^[0-9a-fA-F]{12}\.json$/.test(f)) {
          const fpCandidate = f.slice(0, 12);
          const rec = loadRecord(fpCandidate);
          if (rec && rec.repo === r.repo && !rec.ticket) {
            if (rec.fingerprint === own) {
              foundRecord = rec;
              matchedFp = fpCandidate;
              break;
            }
            if (rec.pr) {
              const provenList = rec.provenOn || (rec.verifiedOn ? [rec.verifiedOn] : []);
              if (provenList.includes(r.image)) {
                foundRecord = rec;
                matchedFp = fpCandidate;
                break;
              }
            }
          }
        }
      }
    }
  }

  const fp = foundRecord ? (foundRecord.fingerprint || matchedFp) : own;

  if (foundRecord && foundRecord.pr) {
    const checkVal = foundRecord.check ?? 1;
    if (checkVal >= CHECK) {
      log("SKIP", `fix ${fp} already open as PR #${foundRecord.pr.number}`);
      if (foundRecord.fingerprint !== own) {
        const newRecord = { ...foundRecord, fingerprint: own, sameAs: fp };
        saveJson(path.join(workDir, "fixes", `${own}.json`), newRecord);
      }
      return null;
    }
  }

  if (foundRecord && !foundRecord.pr) {
    if (foundRecord.status === "needs-you") {
      log("SKIP", `fix ${fp} already handed to you`);
      return null;
    }
    if (foundRecord.status === "dry-run-verified") {
      log("SKIP", `fix ${fp} already verified in a dry run`);
      return null;
    }
  }

  if (countFix(nightId, r.repo, 0) >= 3) {
    return null;
  }
  countFix(nightId, r.repo, 1);
  return { fp, record: foundRecord };
}

export function recordPullRequest(job: Job, pr: PullRequest, title: string) {
  const fp = job.state.fp;
  const failureImage = job.state.failure.image;
  const proven = job.state.proven;
  const provenOn = proven?.provenOn || [failureImage];
  const verifyMs = proven?.ms;

  const patch = {
    status: "pr-open",
    pr,
    title,
    check: CHECK,
    verifiedOn: failureImage,
    provenOn,
    ...(verifyMs !== undefined ? { verifyMs } : {}),
  };

  saveRecord(job, patch);

  if (!job.state.ticket) {
    const resPath = resultPath(job.state.failure.runId);
    if (fs.existsSync(resPath)) {
      const resData = loadJson(resPath, {});
      resData.pr = pr;
      resData.fixedBy = "tirion";
      saveJson(resPath, resData);
    }
  }

  const failureFp = job.state.failure.fingerprint;
  if (failureFp && failureFp !== fp) {
    const rec = loadRecord(fp);
    const copyRec = {
      ...rec,
      fingerprint: failureFp,
      sameAs: fp,
    };
    saveJson(path.join(workDir, "fixes", `${failureFp}.json`), copyRec);
  }
}
