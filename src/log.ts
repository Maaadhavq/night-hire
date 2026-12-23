// Append-only hash-chained night log with file locking, crash repair, and chain verification.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface NightLog {
  event(kind: string, repo: string | null, step: string | null, msg: string, data?: unknown): void;
}

export interface Chain {
  ok: boolean;
  lines: number;
  forks: number[];
  brokenAt?: number;
}

interface LogEvent {
  seq: number;
  ts: string;
  kind: string;
  repo: string | null;
  step: string | null;
  msg: string;
  data?: unknown;
  prev: string;
}

const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5;
const WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  Atomics.wait(WAIT_BUF, 0, 0, ms);
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function isProcessDead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ESRCH";
  }
}

type LockState = "stale" | "alive" | "gone";

function checkLockState(lockPath: string): LockState {
  try {
    const stat = fs.statSync(lockPath);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
      return "stale";
    }
    const raw = fs.readFileSync(lockPath, "utf8").trim();
    const pid = Number.parseInt(raw, 10);
    if (!Number.isNaN(pid) && pid > 0) {
      return isProcessDead(pid) ? "stale" : "alive";
    }
    return "alive";
  } catch (err) {
    // If the lock vanished before we could inspect it, do not delete a replacement lock.
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? "gone" : "alive";
  }
}

function removeLockQuietly(lockPath: string): void {
  try {
    fs.rmSync(lockPath, { force: true });
  } catch {
    // Another writer may have already removed the lock.
  }
}

function acquireLock(lockPath: string): void {
  while (true) {
    try {
      fs.writeFileSync(lockPath, String(process.pid), { flag: "wx" });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        const state = checkLockState(lockPath);
        if (state === "stale") {
          removeLockQuietly(lockPath);
          continue;
        }
        if (state === "gone") {
          continue;
        }
        sleepSync(LOCK_WAIT_MS);
        continue;
      }
      // On Windows, a lock file being deleted can briefly fail with EPERM or EBUSY.
      if (code === "EPERM" || code === "EBUSY") {
        sleepSync(LOCK_WAIT_MS);
        continue;
      }
      throw err;
    }
  }
}

function formatIstTimestamp(date: Date): string {
  const ist = new Date(date.getTime() + 330 * 60_000);
  const yyyy = String(ist.getUTCFullYear()).padStart(4, "0");
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const hh = String(ist.getUTCHours()).padStart(2, "0");
  const min = String(ist.getUTCMinutes()).padStart(2, "0");
  const ss = String(ist.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} IST`;
}

function formatHumanLine(date: Date, kind: string, repo: string | null, step: string | null, msg: string): string {
  const ts = formatIstTimestamp(date);
  const kindCol = kind.padEnd(8);
  const repoCol = (repo ?? "-").padEnd(24);
  const stepCol = (step ?? "-").padEnd(10);
  return `${ts}  ${kindCol}  ${repoCol}  ${stepCol}  ${msg}`;
}

function endsWithNewline(filePath: string): boolean {
  if (!fs.existsSync(filePath)) {
    return true;
  }
  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    return true;
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(1);
    fs.readSync(fd, buf, 0, 1, stat.size - 1);
    return buf[0] === 0x0a;
  } finally {
    fs.closeSync(fd);
  }
}

function appendHumanLine(logPath: string, line: string): void {
  const prefix = endsWithNewline(logPath) ? "" : "\n";
  fs.appendFileSync(logPath, `${prefix}${line}\n`, "utf8");
}

function readTailState(eventsPath: string): { seq: number; prev: string; truncatedChars: number } {
  if (!fs.existsSync(eventsPath)) {
    return { seq: 0, prev: "genesis", truncatedChars: 0 };
  }
  const content = fs.readFileSync(eventsPath, "utf8");
  if (content.length === 0) {
    return { seq: 0, prev: "genesis", truncatedChars: 0 };
  }
  let valid = content;
  let truncatedChars = 0;
  if (!content.endsWith("\n")) {
    const lastNl = content.lastIndexOf("\n");
    valid = lastNl === -1 ? "" : content.slice(0, lastNl + 1);
    truncatedChars = content.length - valid.length;
    // Only the half line goes, so a kill at this moment loses nothing else.
    fs.truncateSync(eventsPath, Buffer.byteLength(valid, "utf8"));
  }
  const lines = valid.split("\n").filter(Boolean);
  if (lines.length === 0) {
    return { seq: 0, prev: "genesis", truncatedChars };
  }
  const lastLine = lines.at(-1) as string;
  const parsed = JSON.parse(lastLine) as { seq: number };
  return { seq: parsed.seq, prev: sha256(lastLine), truncatedChars };
}

function appendEvent(
  eventsPath: string,
  logPath: string,
  seq: number,
  prev: string,
  kind: string,
  repo: string | null,
  step: string | null,
  msg: string,
  data?: unknown,
): string {
  const now = new Date();
  const entry: LogEvent = { seq, ts: now.toISOString(), kind, repo, step, msg, data, prev };
  const line = JSON.stringify(entry);
  fs.appendFileSync(eventsPath, `${line}\n`, "utf8");
  appendHumanLine(logPath, formatHumanLine(now, kind, repo, step, msg));
  return line;
}

export function openNightLog(nightId: string, runsDir: string): NightLog {
  const dir = path.join(runsDir, nightId);
  fs.mkdirSync(dir, { recursive: true });
  const eventsPath = path.join(dir, "events.jsonl");
  const logPath = path.join(dir, "night-shift.log");
  const lockPath = path.join(dir, "events.lock");

  return {
    event(kind: string, repo: string | null, step: string | null, msg: string, data?: unknown): void {
      acquireLock(lockPath);
      try {
        let { seq, prev, truncatedChars } = readTailState(eventsPath);
        if (truncatedChars > 0) {
          const repairMsg = `took out a line that was cut off (${truncatedChars} characters)`;
          const repairLine = appendEvent(eventsPath, logPath, seq + 1, prev, "REPAIR", null, null, repairMsg);
          seq += 1;
          prev = sha256(repairLine);
        }
        appendEvent(eventsPath, logPath, seq + 1, prev, kind, repo, step, msg, data);
      } finally {
        removeLockQuietly(lockPath);
      }
    },
  };
}

export function verifyChain(file: string): Chain {
  if (!fs.existsSync(file)) {
    return { ok: false, lines: 0, forks: [], brokenAt: 1 };
  }
  const rawLines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  if (rawLines.length === 0) {
    return { ok: false, lines: 0, forks: [], brokenAt: 1 };
  }
  const forks: number[] = [];
  let prevOfPrevious: string | undefined;

  for (let i = 0; i < rawLines.length; i += 1) {
    const num = i + 1;
    let ev: { prev?: unknown };
    try {
      ev = JSON.parse(rawLines[i]) as { prev?: unknown };
    } catch {
      return { ok: false, lines: rawLines.length, forks, brokenAt: num };
    }
    const expectedPrev = i === 0 ? "genesis" : sha256(rawLines[i - 1]);
    if (ev.prev !== expectedPrev) {
      if (i > 0 && ev.prev === prevOfPrevious) {
        forks.push(num);
      } else {
        return { ok: false, lines: rawLines.length, forks, brokenAt: num };
      }
    }
    prevOfPrevious = typeof ev.prev === "string" ? ev.prev : undefined;
  }

  return { ok: true, lines: rawLines.length, forks };
}

function forkDetail(eventNum: number): string {
  const prevTarget = eventNum > 2 ? `the hash of event ${eventNum - 2}` : "genesis";
  return `events ${eventNum - 1} and ${eventNum} were written in the same moment by two programs, and both carry ${prevTarget}, so no later event vouches for event ${eventNum - 1}`;
}

export function chainWords(chain: Chain): string {
  if (!chain.ok) {
    return `hash chain BROKEN at event ${chain.brokenAt ?? 1}: the event before it was changed or is missing`;
  }
  if (chain.forks.length === 0) {
    return `hash chain intact (${chain.lines} events)`;
  }
  if (chain.forks.length === 1) {
    return `hash chain intact (${chain.lines} events), but for one fork: ${forkDetail(chain.forks[0])}`;
  }
  const details = chain.forks.map(forkDetail).join("; ");
  return `hash chain intact (${chain.lines} events), but for ${chain.forks.length} forks: ${details}`;
}
