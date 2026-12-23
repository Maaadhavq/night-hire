// The Shift Lead: runs checks across targets and versions during the night shift.
import fs from "node:fs";
import path from "node:path";
import { workDir, runsDir } from "./paths.js";
import { acquireLock, saveJson, loadJson } from "./state.js";
import { openNightLog } from "./log.js";
import { sweepContainers, pickImages } from "./podman.js";
import { runRepoCheck, resultPath } from "./runner.js";
import { askMentor, ToolDeps, EventFn } from "./tools.js";
import { describeModels } from "./models.js";
import {
  currentShift,
  gitRemoteHead,
  lastResult,
  loadTargets,
  repoLabel,
  shiftStatePath,
  Target,
  tagOf,
  recheck,
  internet,
  istClock,
  Shift
} from "./shift/night.js";

export {
  currentShift,
  gitRemoteHead,
  lastResult,
  loadTargets,
  repoLabel,
  shiftStatePath
};
export type { Target };

export interface ShiftOptions {
  hours: number;
  owner?: string;
  mode?: "check" | "fix";
  targets?: Target[];
  deps?: Partial<ToolDeps>;
  images?: (lang: "python" | "node") => string[];
  sweep?: () => Promise<void>;
  remoteHead?: (owner: string, repo: string) => string | null;
  online?: () => Promise<boolean>;
  recheckHours?: number;
  networkRetryMinutes?: number;
  watchMinutes?: number;
  offlineMinutes?: number;
  rounds?: number;
  say?: (kind: string, repo: string | null, step: string | null, msg: string) => void;
  onFailure?: (r: any, ctx: { nightId: string; event: any; owner: string }) => Promise<void>;
  onPass?: (r: any, ctx: { nightId: string; event: any; owner: string }) => Promise<void>;
}

export interface Night {
  nightId: string;
  owner: string;
  opts: ShiftOptions;
  targets: Target[];
  deps: ToolDeps;
  event: EventFn;
  timeLeft: () => number;
  offered: Set<string>;
  heads: Map<string, string | null>;
  checks: number;
}

async function safely(
  n: Night,
  hook: ((r: any, ctx: { nightId: string; event: any; owner: string }) => Promise<void>) | undefined,
  r: any,
  what: "fix" | "first ticket"
) {
  if (!hook || (n.opts.mode ?? "fix") !== "fix") return;
  try {
    await hook(r, { nightId: n.nightId, event: n.event, owner: n.owner });
  } catch (err: any) {
    const msg = String(err?.message || err).slice(0, 300);
    n.event("ERROR", r.repo, null, `${what} for ${r.runId} crashed: ${msg}`);
  }
}

async function offer(n: Night, r: any) {
  if (r.status === "fail" && !n.offered.has(r.runId)) {
    n.offered.add(r.runId);
    await safely(n, n.opts.onFailure, r, "fix");
  }
}

async function waitForInternet(n: Night, target: Target) {
  if (target.repo.startsWith("file://")) return;
  const onlineFn = n.opts.online || internet;
  if (await onlineFn()) return;
  n.event("WAIT", target.repo, null, "no internet: no checks until it is back");
  const offlineMin = n.opts.offlineMinutes ?? 1;
  const intervalMs = Math.max(100, Math.floor(offlineMin * 60 * 1000));
  let waitedMin = 0;
  while (n.timeLeft() > 0) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    waitedMin += offlineMin;
    if (await onlineFn()) {
      const roundedMin = Math.round(waitedMin);
      n.event("WAIT", target.repo, null, `the internet is back after ${roundedMin} min`);
      return;
    }
  }
}

async function check(n: Night, target: Target, image: string, runId: string) {
  n.checks++;
  const errorsDir = path.join(workDir, "errors");
  const errFile = path.join(errorsDir, `${runId}.json`);

  const checkObj = {
    nightId: n.nightId,
    owner: n.owner,
    repo: target.repo,
    image,
    runId
  };

  let r: any;
  try {
    r = await runRepoCheck(checkObj, n.deps);
  } catch (err: any) {
    const msg = String(err?.message || err).slice(0, 300);
    n.event("ERROR", target.repo, null, `check ${runId} crashed: ${msg}`);
    r = {
      runId,
      repo: target.repo,
      image,
      status: "error",
      summary: `crashed: ${msg}`,
      finishedAt: new Date().toISOString()
    };
  }

  if (r.status === "error") {
    const errData = loadJson(errFile, { n: 0 });
    errData.n = (errData.n || 0) + 1;
    saveJson(errFile, errData);
    if (errData.n >= 2) {
      r.summary = `gave up after ${errData.n} errors: ${r.summary || "error"}`;
      saveJson(resultPath(runId), r);
    }
  }

  await offer(n, r);
  return r;
}

async function visit(n: Night, target: Target, image: string, round: number): Promise<number> {
  const rLabel = repoLabel(target.repo);
  const tag = tagOf(image);
  const runId = round === 1 ? `${n.nightId}-${rLabel}-${tag}` : `${n.nightId}-${rLabel}-${tag}-c${round}`;

  const existing = loadJson(resultPath(runId), null);
  if (existing) {
    await offer(n, existing);
    return Number.POSITIVE_INFINITY;
  }

  const prev = lastResult(n.nightId, repoLabel(target.repo), tag);
  let reason: string | null = null;
  if (prev) {
    const remoteHeadFn = n.opts.remoteHead || gitRemoteHead;
    let head = n.heads.get(target.repo);
    if (head === undefined) {
      head = remoteHeadFn(n.owner, target.repo);
      n.heads.set(target.repo, head);
    }
    const times = { recheckMs: (n.opts.recheckHours ?? 2) * 3_600_000, hiccupMs: (n.opts.networkRetryMinutes ?? 20) * 60_000 };
    const { why, due } = recheck(prev, head, Date.now(), times);
    if (why === null) return due;
    reason = why;
  }

  if (n.timeLeft() <= 0) return Number.POSITIVE_INFINITY;

  await waitForInternet(n, target);
  if (n.timeLeft() <= 0) return Number.POSITIVE_INFINITY;

  if (reason) n.event("RECHECK", target.repo, null, reason);
  await check(n, target, image, runId);
  return 0;
}

async function oneRound(n: Night, round: number): Promise<{ count: number; earliest: number }> {
  const roundPathFile = path.join(workDir, "round.json");
  saveJson(roundPathFile, { nightId: n.nightId, round });
  n.heads.clear();

  const imagesFn = n.opts.images || pickImages;
  const pyImages = imagesFn("python");
  const nodeImages = imagesFn("node");

  const repoImagesList = n.targets.map((t) => {
    const imgs = t.lang === "node" ? nodeImages : pyImages;
    return [...imgs].reverse();
  });

  const maxLevels = Math.max(...repoImagesList.map((imgs) => imgs.length));
  let count = 0;
  let earliest = Number.POSITIVE_INFINITY;

  for (let level = 0; level < maxLevels; level++) {
    for (let i = 0; i < n.targets.length; i++) {
      if (n.timeLeft() <= 0) break;
      const imgs = repoImagesList[i];
      if (level < imgs.length) {
        const image = imgs[level];
        const target = n.targets[i];
        const due = await visit(n, target, image, round);
        if (due === 0) {
          count++;
        } else if (due < earliest) {
          earliest = due;
        }
      }
    }
    if (n.timeLeft() <= 0) break;
  }

  return { count, earliest };
}

async function firstTickets(n: Night) {
  if (!n.opts.onPass || (n.opts.mode ?? "fix") !== "fix") return; // nobody gives tickets in this shift
  const imagesFn = n.opts.images || pickImages;
  const pyImages = imagesFn("python");
  const nodeImages = imagesFn("node");

  for (const target of n.targets) {
    const imgs = target.lang === "node" ? nodeImages : pyImages;
    const tags = imgs.map(tagOf);
    let allPassed = true;
    let newestResult: any = null;

    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      const res = lastResult(n.nightId, repoLabel(target.repo), tag);
      if (!res || res.status !== "pass") {
        allPassed = false;
        break;
      }
      if (i === tags.length - 1) {
        newestResult = res;
      }
    }

    if (allPassed && newestResult) {
      await safely(n, n.opts.onPass, newestResult, "first ticket");
    }
  }
}

async function keepWatch(n: Night, firstRound: number) {
  let round = firstRound;
  let checksSinceStart = 0;
  const maxRounds = n.opts.rounds ?? Number.POSITIVE_INFINITY;

  while (round <= maxRounds && n.timeLeft() > 0) {
    const { count, earliest } = await oneRound(n, round);
    checksSinceStart += count;
    await firstTickets(n);

    if (round >= maxRounds || n.timeLeft() <= 0) break;

    const now = Date.now();
    let waitMs = earliest !== Number.POSITIVE_INFINITY ? earliest - now : 1000;
    if (waitMs < 1000) waitMs = 1000;
    const watchMin = n.opts.watchMinutes ?? 10;
    const maxWaitMs = watchMin * 60 * 1000;
    if (waitMs > maxWaitMs) waitMs = maxWaitMs;

    const remaining = n.timeLeft();
    if (remaining <= 0) break;
    if (waitMs > remaining) waitMs = remaining;

    const nextClock = istClock(now + waitMs);
    n.event(
      "WAIT",
      null,
      null,
      `round ${round} done (${count} checks this round, ${checksSinceStart} since this process started); watching ${n.targets.length} repos for new commits; next look at ${nextClock}`
    );

    await new Promise((resolve) => setTimeout(resolve, waitMs));
    round++;
  }
}

export async function runShift(opts: ShiftOptions): Promise<{ nightId: string; checks: number }> {
  const lockPath = path.join(workDir, "shift.lock");
  const lock = acquireLock(lockPath);
  const hbInterval = setInterval(() => {
    try {
      lock.heartbeat();
    } catch {
      // Ignore heartbeat error if lock is released.
    }
  }, 30000);
  try {
    return await theShift(opts);
  } finally {
    clearInterval(hbInterval);
    lock.release();
  }
}


/** The shift itself, once it is sure that no other one runs. */
async function theShift(opts: ShiftOptions): Promise<{ nightId: string; checks: number }> {
  const shiftInfo = currentShift(opts.hours);
  const nightId = shiftInfo.nightId;
  const owner = opts.owner || "Maaadhavq";
  const nightLog = openNightLog(nightId, runsDir);
  const sayFn = opts.say;
  const event: EventFn = (kind, repo, step, msg, data) => {
    nightLog.event(kind, repo, step, msg, data);
    if (sayFn) {
      sayFn(kind, repo, step, msg);
    }
  };

  const deps: ToolDeps = {
    event,
    mentor: askMentor,
    ...opts.deps
  };

  const targets = opts.targets || loadTargets();
  const sweepFn = opts.sweep || sweepContainers;
  await sweepFn();

  const resumed = shiftInfo.resumed;
  const modelsDesc = describeModels();
  const endsClock = istClock(new Date(shiftInfo.endsAt).getTime());

  if (resumed) {
    event("RESTART", null, null, `picked up ${nightId}: ${targets.length} repos, mode ${opts.mode || "fix"}, ends ${endsClock}, models ${modelsDesc}`);
  } else {
    event("START", null, null, `started ${nightId}: ${targets.length} repos, mode ${opts.mode || "fix"}, ends ${endsClock}, models ${modelsDesc}`);
  }

  const roundFile = path.join(workDir, "round.json");
  const roundState = loadJson(roundFile, { nightId: null, round: 1 });
  const startRound = roundState.nightId === nightId ? (roundState.round || 1) : 1;

  const n: Night = {
    nightId,
    owner,
    opts,
    targets,
    deps,
    event,
    timeLeft: () => Math.max(0, new Date(shiftInfo.endsAt).getTime() - Date.now()),
    offered: new Set(),
    heads: new Map(),
    checks: 0
  };

  await keepWatch(n, startRound);
  event("END", null, null, `shift ${nightId} ended after ${n.checks} checks in this run`);
  return { nightId, checks: n.checks };
}
