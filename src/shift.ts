// The Shift Lead: works through every target x Python/Node version until the shift ends, one check at a time.
// A restart after a kill continues the same night: same night id, same log, finished checks skipped, the
// interrupted one resumed from its last checkpoint.
import fs from "node:fs";
import path from "node:path";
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
}

export const shiftStatePath = () => path.join(workDir, "shift.json");
const errorCountPath = (runId: string) => path.join(workDir, "errors", `${runId}.json`);

export function loadTargets(): Target[] {
  const cfg = JSON.parse(fs.readFileSync(path.join(repoRoot, "config", "targets.json"), "utf8"));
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

export async function runShift(opts: ShiftOptions): Promise<{ nightId: string; checks: number }> {
  const owner = opts.owner ?? "Maaadhavq";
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
      `${shift.resumed ? "picked up" : "started"} ${shift.nightId}: ${targets.length} repos, mode ${opts.mode ?? "fix"}, ends ${shift.endsAt}, models ${describeModels()}`,
    );
    const deps: ToolDeps = { event, mentor: askMentor, ...opts.deps };
    const images = opts.images ?? pickImages;
    const timeLeft = () => Date.parse(shift.endsAt) - Date.now();

    for (let cycle = 1; timeLeft() > 0; cycle++) {
      let ranThisCycle = 0;
      for (const t of targets) {
        for (const image of images(t.lang)) {
          if (timeLeft() <= 0) break;
          const tag = image.split(":").pop()!.replace("-slim", "");
          const runId = `${shift.nightId}-${t.repo}-${tag}${cycle > 1 ? `-c${cycle}` : ""}`;
          if (fs.existsSync(resultPath(runId))) continue; // finished before a restart: never redone
          ranThisCycle++;
          checks++;
          try {
            const r = await runRepoCheck({ nightId: shift.nightId, owner, repo: t.repo, image, runId }, deps);
            if (r.status === "error") {
              const n = (loadJson(errorCountPath(runId), { n: 0 }).n as number) + 1;
              saveJson(errorCountPath(runId), { n });
              if (n >= 2) saveJson(resultPath(runId), { ...r, summary: `gave up after ${n} errors: ${r.summary}` }); // don't loop on a broken check
            } else if (r.status === "fail" && (opts.mode ?? "fix") === "fix" && opts.onFailure) {
              await opts.onFailure(r, { nightId: shift.nightId, event, owner });
            }
          } catch (err: any) {
            event("ERROR", t.repo, null, `check ${runId} crashed: ${String(err?.message ?? err).slice(0, 300)}`);
          }
        }
      }
      if (ranThisCycle === 0 && timeLeft() > 0) {
        event("WAIT", null, null, `cycle ${cycle} done; nothing new to check yet`);
        await new Promise((res) => setTimeout(res, Math.min(60_000, Math.max(1_000, timeLeft()))));
      } else if (timeLeft() > 0) {
        event("CYCLE", null, null, `cycle ${cycle} done (${ranThisCycle} checks); starting cycle ${cycle + 1} to re-check every repo`);
      }
    }
    event("END", null, null, `shift ${shift.nightId} ended after ${checks} checks in this run`);
    return { nightId: shift.nightId, checks };
  } finally {
    clearInterval(beat);
    lock.release();
  }
}
