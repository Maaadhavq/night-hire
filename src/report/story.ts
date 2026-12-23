// Produces story items, metrics, and summaries of the night for the morning letter.
import { versionName, versionList, sentence, listed, plural } from "./words.js";
import type { Night, Project, Check, FixRecord } from "./night.js";
import { unreachable } from "./diary.js";

export function count(night: Night, state: "works" | "fixed" | "waiting" | "needs you"): Project[] {
  return (night.projects ?? []).filter((p) => p.state === state);
}

export function answer(night: Night): string {
  const works = count(night, "works").length;
  const fixed = count(night, "fixed").length;
  const needsYou = count(night, "needs you").length;
  const waiting = count(night, "waiting").length;

  let parts = [`${works} yes`, `${fixed} fixed tonight`, `${needsYou} need you`];
  let base = parts.join(" · ");
  if (waiting > 0) {
    base += ` · ${waiting} waiting for Tirion`;
  }
  return base;
}

export function opening(night: Night): string {
  const totalDays = night.firstDays ?? 0;
  const repoCount = (night.projects ?? []).length;
  const repoWord = repoCount === 1 ? "project" : "projects";
  const dayStr = totalDays === 1 ? "1 first day" : `${totalDays} first days`;
  return `last night I had ${dayStr} at work, in ${repoCount} ${repoWord} of yours. Each one on an empty machine, with nothing but the README.`;
}

export function gateWords(gate?: string): string {
  const g = String(gate ?? "").toUpperCase();
  if (g === "OK") return "SonarQube passed";
  if (g === "ERROR") return "SonarQube failed";
  if (g === "NONE") return "SonarQube had nothing to check";
  if (g === "PENDING") return "SonarQube is still looking";
  return "SonarQube has not answered yet";
}

function cleanTitle(title?: string): string {
  let t = String(title ?? "").trim();
  if (t.startsWith("Night Hire: ")) {
    t = t.slice("Night Hire: ".length).trim();
  }
  t = t.replace(/[.]+$/, "");
  const backticks = (t.match(/`/g) || []).length;
  if (backticks % 2 !== 0) {
    const lastIdx = t.lastIndexOf("`");
    if (lastIdx !== -1) {
      t = t.slice(0, lastIdx) + t.slice(lastIdx + 1);
    }
  }
  return t;
}

function deduplicateChangeParts(titleStr: string): string {
  const parts = titleStr.split(/,\s*/);
  const unique: string[] = [];
  let hasDuplicate = false;
  for (const p of parts) {
    if (unique.includes(p)) {
      hasDuplicate = true;
    } else {
      unique.push(p);
    }
  }
  if (!hasDuplicate) {
    return titleStr;
  }
  return unique.join(", ");
}

export function ready(project: Project): { repo: string; number: number; url: string; what: string; proof: string }[] {
  const results: { repo: string; number: number; url: string; what: string; proof: string }[] = [];
  for (const check of project.checks ?? []) {
    const pr = check.fix?.pr ?? check.result?.pr;
    const status = check.fix?.status;
    if (pr && status !== "needs-you") {
      const rawTitle = check.fix?.title ?? check.result?.summary ?? check.result?.cause ?? "";
      const cleaned = cleanTitle(rawTitle);
      const what = deduplicateChangeParts(cleaned);

      const provenOn = check.fix?.provenOn;
      let proof = "";
      if (provenOn && Array.isArray(provenOn) && provenOn.length > 0) {
        const vList = versionList(provenOn);
        proof = `new hires got through on ${vList}; ${gateWords(check.fix?.gate)}`;
      } else {
        proof = gateWords(check.fix?.gate);
      }
      results.push({
        repo: project.repo,
        number: pr.number,
        url: pr.url,
        what,
        proof,
      });
    }
  }
  return results;
}

export function problems(project: Project): string[] {
  const failedChecks = (project.checks ?? []).filter((c) => c.result?.status !== "pass");
  if (failedChecks.length === 0) {
    const hasNoSetup = (project.checks ?? []).some((c) => (c.result?.findings ?? []).some((f: any) => f.kind === "no-setup-steps"));
    if (hasNoSetup) {
      return ["The README gives no commands to run, so I could not check it."];
    }
    return [];
  }

  const output: string[] = [];
  for (const check of failedChecks) {
    const isFixedCheck = Boolean(check.fix?.pr) && check.fix?.status !== "needs-you";
    if (isFixedCheck) {
      continue;
    }
    const versionStr = ` (${versionName(check.result?.image)})`;
    const cause = check.result?.cause;
    const summary = check.result?.summary;

    let why = "";
    if (cause === "needs-secret") {
      why = "The app needs a key, and the README doesn't say how to get one or run without it";
    } else if (cause === "network") {
      why = "The network was too slow for this one, not your fault";
    } else if (cause === "crew-error") {
      why = "The check itself failed";
    } else if (cause === "unknown" && check.result?.mentor) {
      const mentorStr = String(check.result.mentor);
      const mMatch = /cause:\s*([^;]+)/.exec(mentorStr);
      const causeWords = mMatch ? mMatch[1].trim() : summary;
      why = `Setup failed; the Mentor's guess: ${causeWords}`;
    } else {
      why = summary ? summary.replace(/[.]+$/, "") : cause;
    }

    let next = "";
    const fixStatus = check.fix?.status;
    const reason = check.fix?.reason;

    if (fixStatus === "waiting") {
      next = "Tirion takes it as soon as it has free quota again.";
    } else if (cause === "network") {
      next = "I try again tonight.";
    } else if (reason) {
      const mTry = /none of the (\d+) tries/i.exec(reason);
      if (mTry) {
        const nTries = mTry[1];
        if (nTries === "1") {
          next = "Tirion's one try did not get a new hire through, so this one is yours.";
        } else {
          next = `None of Tirion's ${nTries} tries got a new hire through, so this one is yours.`;
        }
      } else if (reason.includes("cheat guard")) {
        next = "Tirion's fix would only have hidden the problem, so the guard refused it.";
      } else if (reason.includes("Tirion made no change")) {
        next = "Tirion found no safe change, so this one is yours.";
      } else {
        next = `Tirion's fix is not ready: ${reason}.`;
      }
    } else {
      if (cause === "needs-secret") {
        next = "Say in the README which key it needs, where to get one, and how to try the app without it.";
      } else if (cause === "needs-database") {
        next = "Say in the README which database it needs and how to create it.";
      } else if (cause === "too-slow") {
        next = "See which step takes so long.";
      } else if (cause === "port-never-opened") {
        next = "Check the run command in the README.";
      }
    }

    let line = `${why}${versionStr}.`;
    if (next) {
      line += ` ${next}`;
    }
    output.push(line);
  }
  return output;
}

export function wentWrong(night: Night): string[] {
  const events = night.events ?? [];
  const lines: string[] = [];

  // 1. kills
  const killsCount = (night.kills ?? []).length;
  if (killsCount > 0) {
    const times = (night.kills ?? []).map((ms) => {
      const d = new Date(ms + 5.5 * 3600_000);
      const hh = String(d.getUTCHours()).padStart(2, "0");
      const mm = String(d.getUTCMinutes()).padStart(2, "0");
      return `${hh}:${mm}`;
    });
    const timesStr = listed(times);
    const resumedSteps = night.resumed ?? [];
    const unfinishedCount = resumedSteps.filter((e) => {
      const m = /skipped\s+(\d+)\s+finished\s+step\(s\)/i.exec(e.msg);
      return m && Number.parseInt(m[1], 10) > 0;
    }).length;
    const pieces = unfinishedCount > 0 ? unfinishedCount : (resumedSteps.length > 0 ? resumedSteps.length : 1);
    const pieceWord = pieces === 1 ? "1 unfinished piece of work" : `${pieces} unfinished pieces of work`;
    lines.push(`The crew was killed on purpose ${killsCount} times (\`kill -9\` at ${timesStr}). It came back ${killsCount} times and went on with ${pieceWord} at the step that was cut off.`);
  } else if ((night.restarts ?? 0) > 0) {
    const rCount = night.restarts;
    lines.push(`The crew stopped and came back ${plural(rCount, "time")}.`);
  }

  // 2. FIX events beginning "Tirion gets another try"
  const anotherTryCount = events.filter((e) => e.kind === "FIX" && e.msg.startsWith("Tirion gets another try")).length;
  if (anotherTryCount > 0) {
    lines.push(`Tirion was not right the first time: ${plural(anotherTryCount, "change")} went back with what the next new hire hit.`);
  }

  // 3. GUARD events beginning "rejected"
  const guardEvents = events.filter((e) => e.kind === "GUARD" && e.msg.toLowerCase().startsWith("rejected")).length;
  if (guardEvents > 0) {
    lines.push(`The guard refused ${plural(guardEvents, "change")} from Tirion.`);
  }

  // 4. GATE events with "new issue" or "ERROR"
  const gateErrors = events.filter((e) => e.kind === "GATE" && (/new issue|error/i.test(e.msg))).length;
  if (gateErrors > 0) {
    lines.push(`SonarQube found problems in ${plural(gateErrors, "version")} of the pull requests.`);
  }

  // 5. first FIX event with "free quota for today is used up"
  const quotaEvent = events.find((e) => e.kind === "FIX" && e.msg.includes("free quota for today is used up"));
  if (quotaEvent) {
    const d = new Date(Date.parse(quotaEvent.ts) + 5.5 * 3600_000);
    const timeStr = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    const hasWaiting = (night.projects ?? []).some((p) => p.checks.some((c) => c.fix?.status === "waiting"));
    if (hasWaiting) {
      lines.push(`Tirion's free models ran out of quota from ${timeStr} on, so some fixes are still waiting.`);
    } else {
      lines.push(`Tirion's free models ran out of quota from ${timeStr} on.`);
    }
  }

  // 6. WAIT events
  const waitEvents = events.filter((e) => e.kind === "WAIT" && e.msg);
  let activeStart: { ts: string; timeStr: string } | null = null;
  const outages: { start: string; end: string | null; untilEnd: boolean }[] = [];

  for (const ev of waitEvents) {
    const lower = ev.msg.toLowerCase();
    if (lower.includes("no internet")) {
      const d = new Date(Date.parse(ev.ts) + 5.5 * 3600_000);
      const timeStr = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      activeStart = { ts: ev.ts, timeStr };
    } else if (lower.includes("the internet is back") && activeStart) {
      const d = new Date(Date.parse(ev.ts) + 5.5 * 3600_000);
      const endStr = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      outages.push({ start: activeStart.timeStr, end: endStr, untilEnd: false });
      activeStart = null;
    }
  }
  if (activeStart) {
    outages.push({ start: activeStart.timeStr, end: null, untilEnd: true });
  }

  for (const o of outages) {
    if (o.untilEnd || !o.end) {
      lines.push(`The internet was gone from ${o.start} until the end. I waited for it, because no project can be set up without it.`);
    } else {
      lines.push(`The internet was gone from ${o.start} to ${o.end}. I waited for it, because no project can be set up without it.`);
    }
  }

  // 7. ERROR events
  const errorEvents = events.filter((e) => e.kind === "ERROR");
  if (errorEvents.length > 0) {
    const groups: { key: string; startTs: string; endTs: string; count: number; text: string; repoNames: Set<string> }[] = [];

    for (const err of errorEvents) {
      const msg = err.msg ?? "";
      const repo = err.repo;
      const key = msg.slice(0, 30);

      let text = msg;
      const isUnreach = unreachable(msg) || msg.includes("git clone failed:");
      if (isUnreach) {
        text = "I could not reach GitHub. That is my side, not yours.";
      } else if (text.length > 160) {
        text = text.slice(0, 160) + "…";
      }

      const existing = groups.find((g) => g.key === key);
      if (existing) {
        existing.endTs = err.ts;
        existing.count++;
        if (repo) existing.repoNames.add(repo);
      } else {
        const rSet = new Set<string>();
        if (repo) rSet.add(repo);
        groups.push({ key, startTs: err.ts, endTs: err.ts, count: 1, text, repoNames: rSet });
      }
    }

    let errorLinesAdded = 0;
    let extraErrorsCount = 0;

    for (const g of groups) {
      if (errorLinesAdded >= 8) {
        extraErrorsCount += g.count;
        continue;
      }
      const dStart = new Date(Date.parse(g.startTs) + 5.5 * 3600_000);
      const startHhMm = `${String(dStart.getUTCHours()).padStart(2, "0")}:${String(dStart.getUTCMinutes()).padStart(2, "0")}`;
      const dEnd = new Date(Date.parse(g.endTs) + 5.5 * 3600_000);
      const endHhMm = `${String(dEnd.getUTCHours()).padStart(2, "0")}:${String(dEnd.getUTCMinutes()).padStart(2, "0")}`;

      let timePart = startHhMm;
      if (g.count > 1 && startHhMm !== endHhMm) {
        timePart = `${startHhMm} to ${endHhMm}`;
      }

      let lineStr = "";
      const repoCount = g.repoNames.size;
      if (g.count === 1) {
        if (repoCount === 1) {
          const rName = [...g.repoNames][0];
          lineStr = `${startHhMm} ${rName}: ${g.text}`;
        } else {
          lineStr = `${startHhMm}: ${g.text}`;
        }
      } else {
        let countAndRepos = `, ${g.count} times`;
        if (repoCount > 0) {
          countAndRepos = `, ${g.count} times in ${repoCount} project${repoCount === 1 ? "" : "s"}`;
        }
        lineStr = `${timePart}${countAndRepos}: ${g.text}`;
      }

      lines.push(lineStr);
      errorLinesAdded++;
    }

    if (extraErrorsCount > 0) {
      lines.push(`And ${extraErrorsCount} more errors, all in the night log.`);
    }
  }

  if (lines.length === 0) {
    return ["Nothing. I checked twice, because that is what a new hire does."];
  }
  return lines;
}

export function postscript(night: Night): string | null {
  const allPrs: { what: string }[] = [];
  for (const p of night.projects ?? []) {
    const rList = ready(p);
    for (const r of rList) {
      allPrs.push({ what: r.what });
    }
  }

  if (allPrs.length < 2) {
    return null;
  }

  const clauseCounts = new Map<string, number>();
  for (const pr of allPrs) {
    const parts = pr.what.split(",").map((s) => s.trim());
    for (const part of parts) {
      if (/^(raise|add|change)\s+/i.test(part)) {
        clauseCounts.set(part, (clauseCounts.get(part) || 0) + 1);
      }
    }
  }

  let bestClause: string | null = null;
  let maxCount = 1;
  for (const [clause, countVal] of clauseCounts.entries()) {
    if (countVal > maxCount) {
      maxCount = countVal;
      bestClause = clause;
    }
  }

  if (maxCount >= 2 && bestClause) {
    return `P.S. ${maxCount} of these pull requests share one line: ${bestClause}. If you start projects by copying an old one, fix that line there first.`;
  }

  return null;
}
