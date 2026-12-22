// The Shift Lead: checks every target x Python/Node version once, then keeps watch until the shift ends: a repo is
// checked again when its default branch gets a new commit, or after `recheckHours` (base images and package indexes
// change overnight). Between rounds it waits, writing a heartbeat line, instead of hammering GitHub.
// A restart after a kill continues the same night: same night id, same log, same round, finished checks skipped, the
// interrupted one resumed from its last checkpoint.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT } from "./bins.js";
import { repoRoot, runsDir, workDir, newNightId } from "./paths.js";
import { saveJson, loadJson, acquireLock } from "./state.js";
import { openNightLog } from "./log.js";
import { sweepContainers, pickImages } from "./podman.js";
import { describeModels } from "./models.js";
import { runRepoCheck, resultPath, type CheckResult } from "./runner.js";
import { askMentor, type ToolDeps, type EventFn } from "./tools.js";

export interface Target { repo: string; lang: "python" | "node"; notes?: string }
export interface ShiftOptions {
  hours: number;
  owner?: string;
  mode?: "check" | "fix";
  targets?: Target[];
  /** Hooks for tests and fix mode. */
  deps?: Partial<ToolDeps>;
  onFailure?: (r: CheckResult, ctx: { nightId: string; event: EventFn; owner: string }) => Promise<void>;
  images?: (lang: "python" | "node") => string[];
  sweep?: () => Promise<void>;
  /** Check a repo again after this many hours even without a new commit. Default 2. */
  recheckHours?: number;
  /** A check that hit a network hiccup (or crashed) is retried after this many minutes. Default 20. */
  networkRetryMinutes?: number;
  /** Minutes between looks for new commits once every repo is checked. Default 10. */
  watchMinutes?: number;
  /** Latest commit on the repo's default branch, or null if unknown. */
  remoteHead?: (owner: string, repo: string) => string | null;
}

export const shiftStatePath = () => path.join(workDir, "shift.json");
const roundPath = () => path.join(workDir, "round.json");
const errorCountPath = (runId: string) => path.join(workDir, "errors", `${runId}.json`);
const tagOf = (image: string) => image.split(":").pop()!.replace("-slim", "");
/** A repo's name for file names: "owner/x" or "file:///tmp/x" become "x". */
export const repoLabel = (repo: string) => repo.replace(/^file:\/\//, "").split("/").filter(Boolean).pop() ?? repo;
const istClock = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(11, 16) + " IST";

export function loadTargets(): Target[] {
  const file = process.env.NIGHT_HIRE_TARGETS_FILE || path.join(repoRoot, "config", "targets.json"); // tests use a short list
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  return cfg.targets as Target[];
}

/** The current shift (if its end is still ahead), else a new one. */
export function currentShift(hours: number): { nightId: string; startedAt: string; endsAt: string; resumed: boolean } {
  const saved = loadJson(shiftStatePath(), null);
  if (saved && Date.parse(saved.endsAt) > Date.now()) return { ...saved, resumed: true };
  const now = new Date();
  const fresh = { nightId: newNightId(now), startedAt: now.toISOString(), endsAt: new Date(now.getTime() + hours * 3600_000).toISOString() };
  saveJson(shiftStatePath(), fresh);
  return { ...fresh, resumed: false };
}

export function gitRemoteHead(owner: string, repo: string): string | null {
  const r = spawnSync(GIT, ["ls-remote", `https://github.com/${owner}/${repo}`, "HEAD"], { encoding: "utf8", timeout: 30_000 });
  return r.status === 0 ? r.stdout.split(/\s/)[0] || null : null;
}

/** The newest finished check of this repo on this image tonight. */
export function lastResult(nightId: string, repo: string, tag: string): CheckResult | null {
  const dir = path.join(workDir, "results");
  if (!fs.existsSync(dir)) return null;
  const base = `${nightId}-${repo}-${tag}`;
  let best: CheckResult | null = null;
  for (const f of fs.readdirSync(dir)) {
    if (f !== `${base}.json` && !new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-c\\d+\\.json$`).test(f)) continue;
    const r = loadJson(path.join(dir, f), null) as CheckResult | null;
    if (r && (!best || r.finishedAt > best.finishedAt)) best = r;
  }
  return best;
}

export async function runShift(opts: ShiftOptions): Promise<{ nightId: string; checks: number }> {
  const owner = opts.owner ?? "Maaadhavq";
  const recheckMs = (opts.recheckHours ?? 2) * 3600_000;
  const watchMs = (opts.watchMinutes ?? 10) * 60_000;
  const networkRetryMs = (opts.networkRetryMinutes ?? 20) * 60_000;
  const remoteHead = opts.remoteHead ?? gitRemoteHead;
  fs.mkdirSync(workDir, { recursive: true });
  const lock = acquireLock(path.join(workDir, "shift.lock")); // throws if another shift is alive
  const beat = setInterval(() => lock.heartbeat(), 30_000);
  beat.unref();
  const shift = currentShift(opts.hours);
  const log = openNightLog(shift.nightId, runsDir);
  const event: EventFn = (kind, repo, step, msg, data) => log.event(kind, repo, step, msg, data as any);
  let checks = 0;
  try {
    await (opts.sweep ?? (() => sweepContainers()))(); // containers left by a killed run
    const targets = opts.targets ?? loadTargets();
    event(
      shift.resumed ? "RESTART" : "START",
      null,
      null,
      `${shift.resumed ? "picked up" : "started"} ${shift.nightId}: ${targets.length} repos, mode ${opts.mode ?? "fix"}, ends ${istClock(Date.parse(shift.endsAt))}, models ${describeModels()}`,
    );
    const deps: ToolDeps = { event, mentor: askMentor, ...opts.deps };
    const images = opts.images ?? pickImages;
    const timeLeft = () => Date.parse(shift.endsAt) - Date.now();
    const fixing = (opts.mode ?? "fix") === "fix" && !!opts.onFailure;
    const offered = new Set<string>();
    const fixSafely = async (r: CheckResult) => {
      try {
        await opts.onFailure!(r, { nightId: shift.nightId, event, owner });
      } catch (err: any) {
        event("ERROR", r.repo, null, `fix for ${r.runId} crashed: ${String(err?.message ?? err).slice(0, 300)}`);
      }
    };
    const savedRound: any = loadJson(roundPath(), null);
    let round = savedRound?.nightId === shift.nightId ? Number(savedRound.round) || 1 : 1;

    for (; timeLeft() > 0; round++) {
      saveJson(roundPath(), { nightId: shift.nightId, round });
      let ran = 0;
      let nextDue = Number.POSITIVE_INFINITY;
      // Breadth-first, newest version first: every repo gets the newest Python (what most newcomers install, and where
      // old pins break) before any repo gets the older ones, so even a slow network gives every repo a verdict early.
      const order = (lang: "python" | "node") => [...images(lang)].reverse();
      const depth = Math.max(0, ...targets.map((x) => order(x.lang).length));
      const heads = new Map<string, string | null>(); // looked up at most once per repo per round
      for (let level = 0; level < depth; level++) {
        for (const t of targets) {
          const image = order(t.lang)[level];
          if (!image) continue;
          if (timeLeft() <= 0) break;
          const tag = tagOf(image);
          const runId = `${shift.nightId}-${repoLabel(t.repo)}-${tag}${round > 1 ? `-c${round}` : ""}`;
          if (fs.existsSync(resultPath(runId))) {
            // Finished before a restart: never redone. A fix it started may have been cut off: offer it once more.
            const done = loadJson(resultPath(runId), null) as CheckResult | null;
            if (done?.status === "fail" && fixing && !offered.has(runId)) {
              offered.add(runId);
              await fixSafely(done);
            }
            continue;
          }
          const last = lastResult(shift.nightId, repoLabel(t.repo), tag);
          if (last) {
            const age = Date.now() - Date.parse(last.finishedAt);
            if (!heads.has(t.repo)) heads.set(t.repo, remoteHead(owner, t.repo));
            const head = heads.get(t.repo) ?? null;
            const changed = !!head && !!last.commit && !head.startsWith(last.commit);
            // Not the repo's fault: a network hiccup or a crashed check is tried again soon, not in two hours.
            const hiccup = last.cause === "network" || last.status === "error";
            const due = hiccup ? Math.min(recheckMs, networkRetryMs) : recheckMs;
            if (!changed && age < due) {
              nextDue = Math.min(nextDue, Date.parse(last.finishedAt) + due);
              continue;
            }
            event(
              "RECHECK",
              t.repo,
              null,
              changed
                ? `new commit ${head!.slice(0, 7)} on the default branch (last checked ${last.commit}): checking again on ${tag}`
                : hiccup
                  ? `the check on ${tag} ${Math.round(age / 60_000)} min ago hit a network hiccup: trying again`
                  : `last checked ${Math.round(age / 60_000)} min ago on ${tag}: checking again (base images and package indexes change overnight)`,
            );
          }
          ran++;
          checks++;
          try {
            const r = await runRepoCheck({ nightId: shift.nightId, owner, repo: t.repo, image, runId }, deps);
            if (r.status === "error") {
              const n = (loadJson(errorCountPath(runId), { n: 0 }).n as number) + 1;
              saveJson(errorCountPath(runId), { n });
              if (n >= 2) saveJson(resultPath(runId), { ...r, summary: `gave up after ${n} errors: ${r.summary}` }); // don't loop on a broken check
            } else if (r.status === "fail" && fixing) {
              offered.add(runId);
              await fixSafely(r);
            }
          } catch (err: any) {
            event("ERROR", t.repo, null, `check ${runId} crashed: ${String(err?.message ?? err).slice(0, 300)}`);
          }
        }
      }
      if (timeLeft() <= 0) break;
      const wait = Math.max(1_000, Math.min(watchMs, timeLeft(), nextDue - Date.now()));
      event(
        "WAIT",
        null,
        null,
        `round ${round} done (${ran} checks this round, ${checks} since this process started); watching ${targets.length} repos for new commits; next look at ${istClock(Date.now() + wait)}`,
      );
      await new Promise((res) => setTimeout(res, wait));
    }
    event("END", null, null, `shift ${shift.nightId} ended after ${checks} checks in this run`);
    return { nightId: shift.nightId, checks };
  } finally {
    clearInterval(beat);
    lock.release();
  }
}
