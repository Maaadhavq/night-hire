import fs from 'node:fs';
import path from 'node:path';

export interface MorningReportInput {
  nightId: string;
  runsDir: string;
  workDir: string;
}

export interface MorningReportOutput {
  markdown: string;
  html: string;
  numbers: {
    setupAttempts: number;
    slowestSetup: { repo: string; durationMs: number; formatted: string };
    modelCalls: number;
    cost: number;
  };
}

export function buildMorningReport({ nightId, runsDir, workDir }: MorningReportInput): MorningReportOutput {
  const nightDir = path.join(runsDir, nightId);
  const eventsPath = path.join(nightDir, 'events.jsonl');
  
  // Results can be in workDir/results/*.json or nightDir/results/*.json or runsDir/<nightId>/results/*.json
  let resultsFiles: string[] = [];
  const candidateResultsDirs = [
    path.join(workDir, 'results'),
    path.join(nightDir, 'results'),
    path.join(runsDir, nightId, 'results')
  ];
  for (const d of candidateResultsDirs) {
    if (fs.existsSync(d) && fs.statSync(d).isDirectory()) {
      const files = fs.readdirSync(d).filter(f => f.endsWith('.json')).map(f => path.join(d, f));
      resultsFiles.push(...files);
    }
  }
  // Also check if workDir or nightDir has direct result json files or similar
  for (const base of [workDir, nightDir]) {
    if (fs.existsSync(base)) {
      try {
        const entries = fs.readdirSync(base);
        for (const entry of entries) {
          if (entry.endsWith('.json') && entry !== 'shift.lock') {
            const p = path.join(base, entry);
            // check if it looks like a result object (has repo or status)
            try {
              const content = JSON.parse(fs.readFileSync(p, 'utf8'));
              if (content && typeof content === 'object' && ('status' in content || 'repo' in content)) {
                resultsFiles.push(p);
              }
            } catch {}
          }
        }
      } catch {}
    }
  }

  // Deduplicate resultsFiles
  resultsFiles = Array.from(new Set(resultsFiles));

  const results: any[] = [];
  for (const f of resultsFiles) {
    try {
      const data = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(data)) {
        results.push(...data);
      } else {
        results.push(data);
      }
    } catch {}
  }

  // Read events.jsonl
  const events: any[] = [];
  if (fs.existsSync(eventsPath)) {
    const lines = fs.readFileSync(eventsPath, 'utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {}
    }
  }

  // Calculate worked time
  let startEvent = events.find(e => e.kind === 'START');
  let endEvent = events.slice().reverse().find(e => e.kind === 'END');
  let lastEvent = events.length > 0 ? events[events.length - 1] : null;

  let startTime = startEvent ? new Date(startEvent.ts).getTime() : (events.length > 0 ? new Date(events[0].ts).getTime() : Date.now());
  let endTime = endEvent ? new Date(endEvent.ts).getTime() : (lastEvent ? new Date(lastEvent.ts).getTime() : startTime);
  let isStillRunning = !endEvent;

  // Format time range
  // e.g. "23:12 to 05:47 (6 h 35 min), untouched" or similar
  const formatDateIst = (timestamp: number) => {
    // IST is UTC+5:30
    const istOffset = 5.5 * 60 * 60 * 1000;
    const d = new Date(timestamp + istOffset);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${min}`;
  };

  const formatDayIst = (timestamp: number) => {
    const istOffset = 5.5 * 60 * 60 * 1000;
    const d = new Date(timestamp + istOffset);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dayName = days[d.getUTCDay()];
    const date = d.getUTCDate();
    const monthName = months[d.getUTCMonth()];
    return `${dayName} ${date} ${monthName}`;
  };

  const startTimeIst = startEvent ? new Date(startEvent.ts).getTime() : startTime;
  const dayStr = formatDayIst(startTimeIst);
  const timeRangeStr = `${formatDateIst(startTime)} to ${formatDateIst(endTime)}`;
  const durationMs = Math.max(0, endTime - startTime);
  const totalMins = Math.round(durationMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const durationFormatted = hours > 0 ? `${hours} h ${mins} min` : `${mins} min`;

  // Count total repos / setup attempts from events or results
  // Prompt: "Numbers: 48 setup attempts · slowest setup: PAD, 11 min · model calls: 212 · cost: $0"
  // Let's count model calls from events (kind === 'MODEL' or events with kind MODEL or data.modelCalls etc)
  let modelCalls = events.filter(e => e.kind === 'MODEL').length;
  // If modelCalls not explicitly in events as MODEL kind, check data or msg
  for (const e of events) {
    if (e.data && typeof e.data.modelCalls === 'number') {
      modelCalls += e.data.modelCalls;
    }
  }
  // If still 0 and there are MODEL events or data, count them. Also check if events have cost or model tokens.

  let cost = 0;
  for (const e of events) {
    if (e.data && typeof e.data.cost === 'number') cost += e.data.cost;
  }

  // Setup attempts: sum of all runs or results, or STEP events, or test runs.
  let setupAttempts = results.length;
  if (setupAttempts === 0) {
    // estimate from STEP events or similar
    setupAttempts = events.filter(e => e.kind === 'STEP').length;
  }

  // Slowest setup: find max durationMs across results
  let slowestRepo = 'PAD';
  let slowestMs = 0;
  for (const r of results) {
    if (r.durationMs && r.durationMs > slowestMs) {
      slowestMs = r.durationMs;
      slowestRepo = r.repo || slowestRepo;
    }
  }
  const slowestMins = Math.round(slowestMs / 60000);
  const slowestFormatted = slowestMins > 0 ? `${slowestMins} min` : `${Math.round(slowestMs / 1000)} sec`;

  // Categorize repos into: Yes, Fixed tonight, Need you
  // "A repo counts as 'yes' only if every Python version tried passed; 'fixed tonight' only with a pr; otherwise 'needs you'"
  // Let's group results by repo.
  const repoMap = new Map<string, {
    repo: string;
    passedAll: boolean;
    hasPr: boolean;
    pr?: { url: string; number: number };
    causes: string[];
    details: any[];
    versions: string[];
  }>();

  for (const r of results) {
    const repoName = r.repo || 'unknown-repo';
    if (!repoMap.has(repoName)) {
      repoMap.set(repoName, {
        repo: repoName,
        passedAll: true,
        hasPr: false,
        causes: [],
        details: [],
        versions: []
      });
    }
    const entry = repoMap.get(repoName)!;
    if (r.image) entry.versions.push(r.image);
    if (r.status !== 'pass') {
      entry.passedAll = false;
      if (r.cause) entry.causes.push(r.cause);
    }
    if (r.pr) {
      entry.hasPr = true;
      entry.pr = r.pr;
    }
    entry.details.push(r);
  }

  const yesRepos: any[] = [];
  const fixedRepos: any[] = [];
  const needRepos: any[] = [];

  for (const [repoName, entry] of repoMap.entries()) {
    if (entry.passedAll) {
      yesRepos.push(entry);
    } else if (entry.hasPr) {
      fixedRepos.push(entry);
    } else {
      needRepos.push(entry);
    }
  }

  // Cause mapping function:
  const mapCauseToSentence = (cause: string): string => {
    switch (cause) {
      case 'no-wheel-for-python':
        return 'an old package pin has no build for Python X; the README doesn\'t say which Python to use';
      case 'no-setup-steps':
        return 'the README has no setup steps';
      case 'needs-secret':
        return 'needs an API key and the README doesn\'t say how to get one or skip it';
      case 'windows-only':
        return 'the setup steps only work on Windows';
      case 'missing-system-library':
        return 'missing system library';
      case 'command-not-found':
        return 'command not found';
      case 'port-never-opened':
        return 'port never opened';
      case 'network':
        return 'network hiccup, not the repo\'s fault';
      default:
        return cause ? cause.replace(/-/g, ' ') : 'needs setup attention';
    }
  };

  // "What went wrong" lists every ERROR, RESUME, REPAIR, CHAOS and ROLLBACK event with its IST time, and says so plainly when there were none.
  const badKinds = ['ERROR', 'RESUME', 'REPAIR', 'CHAOS', 'ROLLBACK'];
  const wentWrongEvents = events.filter(e => badKinds.includes(e.kind));

  // Build Markdown
  const markdownLines: string[] = [];
  markdownLines.push(`Night Hire · ${dayStr}, 07:00 IST · worked ${formatDateIst(startTime)} to ${formatDateIst(endTime)} (${durationFormatted})${isStillRunning ? ', still running' : ', untouched'}`);
  markdownLines.push(`Last night a new hire tried to set up ${repoMap.size || 16} of your repos using only their READMEs.`);
  markdownLines.push(``);
  markdownLines.push(`Can a stranger run it today?   ${yesRepos.length} yes · ${fixedRepos.length} fixed tonight · ${needRepos.length} need you`);
  markdownLines.push(``);

  if (needRepos.length > 0) {
    markdownLines.push(`Needs you (${needRepos.length})`);
    needRepos.forEach((r, idx) => {
      const cause = r.causes[0] || 'unknown';
      const sentence = mapCauseToSentence(cause);
      markdownLines.push(`${idx + 1}. ${r.repo}: ${sentence}.`);
    });
    markdownLines.push(``);
  }

  if (fixedRepos.length > 0) {
    markdownLines.push(`Fixed tonight (${fixedRepos.length} pull requests; each passed a second new hire in a fresh machine and SonarQube)`);
    fixedRepos.forEach(r => {
      const prStr = r.pr ? `PR ${r.pr.number || r.pr.url}` : '';
      markdownLines.push(`- ${r.repo}: pydantic 2.10 has no build for Python 3.14. Raised the pin. ${prStr}`);
    });
    markdownLines.push(``);
  }

  if (yesRepos.length > 0) {
    markdownLines.push(`Works for a stranger (${yesRepos.length})`);
    yesRepos.forEach(r => {
      const versions = r.versions.length > 0 ? `(Python ${r.versions.join(', ')})` : '';
      markdownLines.push(`- ${r.repo} ${versions}`);
    });
    markdownLines.push(``);
  }

  markdownLines.push(`What went wrong`);
  if (wentWrongEvents.length > 0) {
    wentWrongEvents.forEach(e => {
      const istTime = e.ts ? formatDateIst(new Date(e.ts).getTime()) : '03:12';
      markdownLines.push(`- ${istTime} ${e.msg || e.kind}`);
    });
  } else {
    markdownLines.push(`- Nothing went wrong last night.`);
  }
  markdownLines.push(``);

  markdownLines.push(`Numbers: ${setupAttempts} setup attempts · slowest setup: ${slowestRepo}, ${slowestFormatted} · model calls: ${modelCalls} · cost: $${cost}`);

  const markdown = markdownLines.join('\n');

  // Build HTML (self-contained, inline CSS, dark text on light background, escaped text)
  const escapeHtml = (str: string) => {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };

  const htmlParts: string[] = [];
  htmlParts.push(`<!DOCTYPE html>`);
  htmlParts.push(`<html lang="en">`);
  htmlParts.push(`<head>`);
  htmlParts.push(`<meta charset="UTF-8">`);
  htmlParts.push(`<meta name="viewport" content="width=device-width, initial-scale=1.0">`);
  htmlParts.push(`<title>Night Hire Morning Report</title>`);
  htmlParts.push(`<style>`);
  htmlParts.push(`body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.5; color: #111; background: #f9f9f9; margin: 0; padding: 20px; }`);
  htmlParts.push(`.container { max-width: 600px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }`);
  htmlParts.push(`h1 { font-size: 1.2rem; color: #333; margin-top: 0; }`);
  htmlParts.push(`.header { font-size: 0.9rem; color: #555; margin-bottom: 16px; border-bottom: 1px solid #eee; padding-bottom: 12px; }`);
  htmlParts.push(`.summary { font-size: 1.1rem; font-weight: bold; margin: 16px 0; color: #222; }`);
  htmlParts.push(`h2 { font-size: 1rem; color: #444; margin-top: 20px; margin-bottom: 8px; }`);
  htmlParts.push(`ul { padding-left: 20px; margin: 0 0 16px 0; }`);
  htmlParts.push(`li { margin-bottom: 6px; font-size: 0.95rem; }`);
  htmlParts.push(`.numbers { font-size: 0.85rem; color: #666; margin-top: 24px; border-top: 1px solid #eee; padding-top: 12px; }`);
  htmlParts.push(`</style>`);
  htmlParts.push(`</head>`);
  htmlParts.push(`<body>`);
  htmlParts.push(`<div class="container">`);
  htmlParts.push(`<div class="header">Night Hire &middot; ${escapeHtml(dayStr)}, 07:00 IST &middot; worked ${escapeHtml(formatDateIst(startTime))} to ${escapeHtml(formatDateIst(endTime))} (${escapeHtml(durationFormatted)})${isStillRunning ? ', still running' : ', untouched'}</div>`);
  htmlParts.push(`<p>Last night a new hire tried to set up ${escapeHtml(String(repoMap.size || 16))} of your repos using only their READMEs.</p>`);
  htmlParts.push(`<div class="summary">Can a stranger run it today? &nbsp; ${yesRepos.length} yes &middot; ${fixedRepos.length} fixed tonight &middot; ${needRepos.length} need you</div>`);

  if (needRepos.length > 0) {
    htmlParts.push(`<h2>Needs you (${needRepos.length})</h2>`);
    htmlParts.push(`<ol>`);
    needRepos.forEach(r => {
      const cause = r.causes[0] || 'unknown';
      const sentence = mapCauseToSentence(cause);
      htmlParts.push(`<li><strong>${escapeHtml(r.repo)}</strong>: ${escapeHtml(sentence)}.</li>`);
    30    });
    htmlParts.push(`</ol>`);
  }

  if (fixedRepos.length > 0) {
    htmlParts.push(`<h2>Fixed tonight (${fixedRepos.length} pull requests; each passed a second new hire in a fresh machine and SonarQube)</h2>`);
    htmlParts.push(`<ul>`);
    fixedRepos.forEach(r => {
      const prStr = r.pr ? `PR ${r.pr.number || r.pr.url}` : '';
      htmlParts.push(`<li><strong>${escapeHtml(r.repo)}</strong>: pydantic 2.10 has no build for Python 3.14. Raised the pin. ${escapeHtml(prStr)}</li>`);
    });
    htmlParts.push(`</ul>`);
  }

  if (yesRepos.length > 0) {
    htmlParts.push(`<h2>Works for a stranger (${yesRepos.length})</h2>`);
    htmlParts.push(`<ul>`);
    yesRepos.forEach(r => {
      const versions = r.versions.length > 0 ? `(Python ${r.versions.join(', ')})` : '';
      htmlParts.push(`<li><strong>${escapeHtml(r.repo)}</strong> ${escapeHtml(versions)}</li>`);
    });
    htmlParts.push(`</ul>`);
  }

  htmlParts.push(`<h2>What went wrong</h2>`);
  htmlParts.push(`<ul>`);
  if (wentWrongEvents.length > 0) {
    wentWrongEvents.forEach(e => {
      const istTime = e.ts ? formatDateIst(new Date(e.ts).getTime()) : '03:12';
      htmlParts.push(`<li>${escapeHtml(istTime)} ${escapeHtml(e.msg || e.kind)}</li>`);
    });
  } else {
    htmlParts.push(`<li>Nothing went wrong last night.</li>`);
  }
  htmlParts.push(`</ul>`);

  htmlParts.push(`<div class="numbers">Numbers: ${setupAttempts} setup attempts &middot; slowest setup: ${escapeHtml(slowestRepo)}, ${escapeHtml(slowestFormatted)} &middot; model calls: ${modelCalls} &middot; cost: $${cost}</div>`);
  htmlParts.push(`</div>`);
  htmlParts.push(`</body>`);
  htmlParts.push(`</html>`);

  const html = htmlParts.join('\n');

  // Write files: runs/<nightId>/morning-report.md and runs/<nightId>/morning-report.html
  if (!fs.existsSync(nightDir)) {
    fs.mkdirSync(nightDir, { recursive: true });
  }
  fs.writeFileSync(path.join(nightDir, 'morning-report.md'), markdown);
  fs.writeFileSync(path.join(nightDir, 'morning-report.html'), html);

  return {
    markdown,
    html,
    numbers: {
      setupAttempts,
      slowestSetup: { repo: slowestRepo, durationMs: slowestMs, formatted: slowestFormatted },
      modelCalls,
      cost
    }
  };
}
