// What the Shift Lead knows about a night: targets, shift state, remote HEAD, internet status, results, and recheck decisions.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { workDir, repoRoot, newNightId } from "../paths.js";
import { loadJson, saveJson } from "../state.js";
import { GIT } from "../bins.js";
import type { Lang } from "../tools.js";
import type { CheckResult } from "../runner.js";

export interface Target {
  repo: string;
  lang: Lang;
  notes?: string;
}

export interface Shift {
  nightId: string;
  startedAt: string;
  endsAt: string;
  resumed: boolean;
}

export function shiftStatePath(): string {
  return path.join(workDir, "shift.json");
}

export function tagOf(image: string): string {
  return image.split(":").pop()?.split("-", 1)[0] || image;
}

export function repoLabel(repo: string): string {
  const normalized = repo.replace(/\\/g, "/").replace(/\/{1,99}$/, "");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || repo;
}

export function istClock(ms: number): string {
  const d = new Date(ms + 5.5 * 3600_000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} IST`;
}

export function loadTargets(): Target[] {
  const file = process.env.NIGHT_HIRE_TARGETS_FILE || path.join(repoRoot, "config", "targets.json");
  const data = loadJson(file, { targets: [] });
  return data.targets || data;
}

export function currentShift(hours: number): Shift {
  const statePath = shiftStatePath();
  const saved = loadJson(statePath, null);
  const now = Date.now();
  if (saved && saved.endsAt && Date.parse(saved.endsAt) > now) {
    return { ...saved, resumed: true };
  }
  const nightId = newNightId(new Date(now));
  const startedAt = new Date(now).toISOString();
  const endsAt = new Date(now + hours * 3600_000).toISOString();
  saveJson(statePath, { nightId, startedAt, endsAt });
  return { nightId, startedAt, endsAt, resumed: false };
}

export function gitRemoteHead(owner: string, repo: string): string | null {
  try {
    const res = spawnSync(GIT, ["ls-remote", `https://github.com/${owner}/${repo}`, "HEAD"], {
      encoding: "utf8",
      timeout: 30_000,
    });
    if (res.error || res.status !== 0) return null;
    const line = res.stdout.trim().split(/\s+/)[0];
    return line || null;
  } catch {
    return null;
  }
}

export async function internet(): Promise<boolean> {
  return new Promise((resolve) => {
    let resolved = false;
    let completed = 0;
    const urls = ["https://github.com", "https://pypi.org/simple/pip/"];
    for (const url of urls) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      fetch(url, { method: "HEAD", signal: controller.signal })
        .then(() => {
          clearTimeout(timer);
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
        })
        .catch(() => {
          clearTimeout(timer);
          completed++;
          if (completed === urls.length && !resolved) {
            resolve(false);
          }
        });
    }
  });
}

export function lastResult(nightId: string, repo: string, tag: string): CheckResult | null {
  const dir = path.join(workDir, "results");
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir);
  const regex = new RegExp(`^${nightId}-${repo}-${tag}(\\.json|-c[0-9]+\\.json)$`);
  let latest: CheckResult | null = null;
  let latestTime = -1;
  for (const f of files) {
    if (regex.test(f)) {
      try {
        const filePath = path.join(dir, f);
        const data = loadJson(filePath, null);
        if (data && data.finishedAt) {
          const t = Date.parse(data.finishedAt);
          if (t > latestTime) {
            latestTime = t;
            latest = data;
          }
        }
      } catch {}
    }
  }
  return latest;
}

export function recheck(
  last: CheckResult,
  head: string | null,
  now: number,
  { recheckMs, hiccupMs }: { recheckMs: number; hiccupMs: number }
): { why: string | null; due: number } {
  const tag = tagOf(last.image);

  // 1. New commit on default branch
  if (head && last.commit && !head.startsWith(last.commit)) {
    const shortHead = head.slice(0, 7);
    const why = `new commit ${shortHead} on the default branch (last checked ${last.commit}): checking again on ${tag}`;
    return { why, due: now };
  }

  // 2. Due check interval or hiccup interval
  const finishedAtMs = Date.parse(last.finishedAt);
  const isHiccup = last.cause === "network" || last.status === "error";
  const interval = isHiccup ? Math.min(recheckMs, hiccupMs) : recheckMs;
  const due = finishedAtMs + interval;

  if (due > now) {
    return { why: null, due };
  }

  // 3. Due now, formulate why
  const minutesAgo = Math.round((now - finishedAtMs) / 60_000);
  const why = isHiccup
    ? `the check on ${tag} ${minutesAgo} min ago hit a network hiccup: trying again`
    : `last checked ${minutesAgo} min ago on ${tag}: checking again (base images and package indexes change overnight)`;

  return { why, due };
}
