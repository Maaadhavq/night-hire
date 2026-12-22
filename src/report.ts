// Morning report in plain words (Markdown for the GitHub issue, one self-contained HTML page), built from tonight's
// check results, the fix records and the night log. Only tonight's checks count, and for each repo and version only the
// latest check (a re-check after a new commit replaces the earlier one).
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

const IST = 5.5 * 3600_000;
const clock = (ms: number) => new Date(ms + IST).toISOString().slice(11, 16);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (ms: number) => {
  const d = new Date(ms + IST);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const escapeHtml = (s: string) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
/** "docker.io/library/python:3.14-slim" -> "Python 3.14"; "node:22-slim" -> "Node 22". */
const shortImage = (image: string) => {
  const m = /(python|node):(\d+(?:\.\d+)?)/.exec(String(image ?? ''));
  if (!m) return String(image ?? '?');
  return `${m[1] === 'python' ? 'Python' : 'Node'} ${m[2]}`;
};
const versionList = (vs: string[]) => [...new Set(vs)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ');

function readJsonFiles(dir: string): any[] {
  if (!fs.existsSync(dir)) return [];
  const out: any[] = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (Array.isArray(d)) out.push(...d);
      else out.push(d);
    } catch {
      // a half-written file is skipped; the next report picks it up
    }
  }
  return out;
}

const CAUSE: Record<string, (where: string) => string> = {
  'no-wheel-for-python': (w) => `a pinned package has no ready-made build for ${w}, so setup stops at pip install`,
  'needs-secret': () => "it needs an API key, and the README doesn't say how to get one or run without it",
  'missing-system-library': (w) => `setup needs a system library a clean machine doesn't have (${w})`,
  'command-not-found': (w) => `the README uses a command a clean Linux machine doesn't have (${w})`,
  'module-not-found': (w) => `the code imports a package the requirements don't list (${w})`,
  'port-never-opened': (w) => `the app never started listening after the run command (${w})`,
  'needs-database': () => "it needs a database, and the README doesn't say how to set one up",
  'tests-fail': (w) => `setup works, but the README's own test command fails on a clean machine (${w})`,
  'no-setup-steps': () => 'the README never says how to install or run it',
  'too-slow': (w) => `a setup step did not finish in its time limit (${w})`,
  'unreadable-command': () => "the crew misread one of the README's commands (our mistake, not the repo's)",
  network: () => "a network hiccup during the check, not the repo's fault",
  'crew-error': () => 'the check itself failed; see the night log',
};
const FIX_REASON: Record<string, string> = {
  'neither fix passed a fresh new hire': "none of Tirion's fixes passed a fresh new hire",
  'the next problem needs a person': 'Tirion fixed this one, but the next problem needs you',
  'fix did not pass a fresh new hire': "Tirion's fix did not pass a fresh new hire",
  'cheat guard': "the cheat guard rejected Tirion's fix",
  'Tirion made no change': 'Tirion found no safe change',
  'Tirion budget for the night used up': "the night's Tirion budget ran out first",
  'the fixed README hides its setup commands': "Tirion's fix hid the README's setup commands from the new hire",
};

/** Why there is no pull request yet, when the crew tried or wanted to try. */
function fixReason(fix: any): string | undefined {
  if (fix?.status === 'waiting') return "Tirion hasn't had its turn: the free model quota was used up at the time";
  if (fix?.status !== 'needs-you') return undefined;
  const tries = /^none of the (\d+) tries/.exec(String(fix.reason))?.[1];
  if (tries) return tries === '1' ? "Tirion's fix did not get a fresh new hire all the way through" : `none of Tirion's ${tries} tries got a fresh new hire all the way through`;
  return FIX_REASON[String(fix.reason)];
}

const GATE: Record<string, string> = {
  OK: 'SonarQube gate passed',
  ERROR: 'SonarQube gate failed: not ready',
  NONE: 'SonarQube reported no gate for this PR',
  PENDING: 'SonarQube still analysing',
};

interface Failed { version: string; r: any; fix?: any; pr?: { url: string; number: number } }
interface RepoView { repo: string; passed: string[]; failed: Failed[]; noSetupSteps: boolean }

export function buildMorningReport({ nightId, runsDir, workDir }: MorningReportInput): MorningReportOutput {
  const nightDir = path.join(runsDir, nightId);
  // Tonight's checks only: results of other nights and of tests can share the folder.
  const results = readJsonFiles(path.join(workDir, 'results')).filter(
    (r) => r && typeof r.runId === 'string' && r.runId.startsWith(`${nightId}-`),
  );
  const fixes = new Map<string, any>();
  for (const rec of readJsonFiles(path.join(workDir, 'fixes'))) if (rec?.fingerprint) fixes.set(rec.fingerprint, rec);
  const events: any[] = [];
  const eventsPath = path.join(nightDir, 'events.jsonl');
  if (fs.existsSync(eventsPath)) {
    for (const line of fs.readFileSync(eventsPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        // a torn last line after a kill; the log repairs it on the next start
      }
    }
  }

  // When the crew worked, and how often it was interrupted.
  const at = (e: any) => Date.parse(e?.ts);
  const start = events.find((e) => e.kind === 'START');
  const end = [...events].reverse().find((e) => e.kind === 'END');
  const startMs = start ? at(start) : events.length ? at(events[0]) : Date.now();
  const endMs = end ? at(end) : events.length ? at(events[events.length - 1]) : startMs;
  const mins = Math.round(Math.max(0, endMs - startMs) / 60_000);
  const span = `${clock(startMs)} to ${clock(endMs)} IST (${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`})`;
  const kills = events.filter((e) => e.kind === 'CHAOS').length;
  const restarts = events.filter((e) => e.kind === 'RESTART' && /^picked up/.test(String(e.msg ?? ''))).length;
  const resumes = events.filter((e) => e.kind === 'RESUME').length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const interruptions = kills || restarts
    ? `; ${plural(kills, 'planned kill')}, ${plural(restarts, 'restart')}, ${plural(resumes, 'check')} resumed`
    : '; never interrupted';
  const header = `Night Hire · ${day(startMs)} · worked ${span}${end ? '' : ', still running'}${interruptions}`;

  // Latest result per repo and version.
  const latest = new Map<string, any>();
  for (const r of results) {
    const key = `${r.repo}|${r.image}`;
    const prev = latest.get(key);
    if (!prev || String(r.finishedAt ?? '') >= String(prev.finishedAt ?? '')) latest.set(key, r);
  }
  const repos = new Map<string, RepoView>();
  for (const r of latest.values()) {
    const name = String(r.repo ?? 'unknown repo');
    const v = repos.get(name) ?? { repo: name, passed: [], failed: [], noSetupSteps: false };
    repos.set(name, v);
    const version = shortImage(r.image);
    if (r.status === 'pass') {
      v.passed.push(version);
    } else {
      const fix = r.fingerprint ? fixes.get(r.fingerprint) : undefined;
      v.failed.push({ version, r, fix, pr: fix?.pr ?? r.pr });
    }
    if ((r.findings ?? []).some((f: any) => f?.kind === 'no-setup-steps')) v.noSetupSteps = true;
  }
  const all = [...repos.values()].sort((a, b) => a.repo.localeCompare(b.repo));
  const yes = all.filter((v) => v.failed.length === 0 && !v.noSetupSteps);
  const fixed = all.filter((v) => v.failed.length > 0 && v.failed.every((f) => f.pr));
  const need = all.filter((v) => !yes.includes(v) && !fixed.includes(v));

  const needLine = (v: RepoView): string => {
    const open = v.failed.filter((f) => !f.pr);
    if (open.length === 0) return "the README gives no commands to run, so the new hire couldn't check it";
    // One reason per distinct problem: 3.14 and 3.12 often stop for different ones.
    const byCause = new Map<string, Failed[]>();
    for (const f of open) byCause.set(String(f.r.cause ?? ''), [...(byCause.get(String(f.r.cause ?? '')) ?? []), f]);
    return [...byCause.values()].map((group) => reasonFor(v, group)).join('; ');
  };
  const reasonFor = (v: RepoView, open: Failed[]): string => {
    const first = open[0];
    const where = versionList(open.map((f) => f.version));
    const cause = String(first.r.cause ?? '');
    const mentorCause = /cause:\s*([^;]+)/i.exec(String(first.r.mentor ?? ''))?.[1]?.trim();
    // The rules name the exact package, library or command when they know it: use their words.
    const exact = first.r.confident && first.r.summary && ['no-wheel-for-python', 'missing-system-library', 'command-not-found', 'module-not-found', 'tests-fail', 'no-setup-steps'].includes(cause)
      ? (w: string) => `${String(first.r.summary).replace(/\.+$/, '')} (${w})`
      : undefined;
    const describe = exact ?? CAUSE[cause] ??
      (mentorCause
        ? (w: string) => `setup failed on ${w}; the Mentor's reading: ${mentorCause}`
        : (w: string) => `setup failed on ${w} for a reason the rules don't know yet (the night log has the error)`);
    let line = describe(where);
    const reason = fixReason(first.fix);
    if (reason) line += `; ${reason}`;
    if (v.noSetupSteps && cause !== 'no-setup-steps') line += '; the README also gives no commands to run';
    return line;
  };
  const fixedLine = (v: RepoView): string => {
    const byPr = new Map<string, Failed[]>();
    for (const f of v.failed.filter((x) => x.pr)) byPr.set(f.pr!.url, [...(byPr.get(f.pr!.url) ?? []), f]);
    return [...byPr.entries()]
      .map(([url, group]) => {
        const f = group[0];
        const what = f.fix?.title ?? f.r.summary ?? String(f.r.cause ?? '').replace(/-/g, ' ');
        return `${what} on ${versionList(group.map((g) => g.version))}: ${url} (${GATE[String(f.fix?.gate)] ?? 'SonarQube gate not read yet'})`;
      })
      .join('; ');
  };
  const yesLine = (v: RepoView) => `${v.repo} (${versionList(v.passed)})`;

  const bad = events.filter((e) => ['ERROR', 'RESUME', 'REPAIR', 'CHAOS', 'ROLLBACK', 'GUARD'].includes(e.kind));
  const wrong = bad.slice(0, 20).map((e) => `${clock(at(e))} ${e.repo ? `${e.repo}: ` : ''}${e.msg ?? e.kind}`);
  if (bad.length > 20) wrong.push(`and ${bad.length - 20} more in the night log`);

  let slowest = { repo: '-', durationMs: 0 };
  for (const r of results) if ((r.durationMs ?? 0) > slowest.durationMs) slowest = { repo: String(r.repo), durationMs: r.durationMs };
  const slowFmt = slowest.durationMs >= 60_000 ? `${Math.round(slowest.durationMs / 60_000)} min` : `${Math.round(slowest.durationMs / 1000)} s`;
  const tirionSessions = events.filter((e) => e.kind === 'FIX' && /^Tirion (is fixing|gets another try)/.test(String(e.msg ?? ''))).length;
  const mentorAnswers = events.filter((e) => e.kind === 'STEP' && /Mentor:/.test(String(e.msg ?? ''))).length;
  const prs = new Set(all.flatMap((v) => v.failed.filter((f) => f.pr).map((f) => f.pr!.url))).size;
  const numbersLine = `Numbers: ${results.length} setup attempts · slowest: ${slowest.repo}, ${slowFmt} · Tirion sessions: ${tirionSessions} · Mentor model answers: ${mentorAnswers} · pull requests: ${prs} · cost: $0 (free tiers)`;

  const intro = `Last night a new hire tried to set up ${all.length} of your repos using only their READMEs, each time in a brand-new container.`;
  const summary = `Can a stranger run it today?   ${yes.length} yes · ${fixed.length} fixed tonight · ${need.length} need you`;

  const md: string[] = [header, '', intro, '', `**${summary}**`, ''];
  if (need.length) {
    md.push(`### Needs you (${need.length})`);
    need.forEach((v, i) => md.push(`${i + 1}. ${v.repo}: ${needLine(v)}.`));
    md.push('');
  }
  if (fixed.length) {
    md.push(`### Fixed tonight (${fixed.length})`, 'Each pull request passed a second new hire in a brand-new container. None is merged: they wait for you.');
    fixed.forEach((v) => md.push(`- ${v.repo}: ${fixedLine(v)}`));
    md.push('');
  }
  if (yes.length) {
    md.push(`### Works for a stranger (${yes.length})`);
    yes.forEach((v) => md.push(`- ${yesLine(v)}`));
    md.push('');
  }
  md.push('### What went wrong');
  if (wrong.length) wrong.forEach((l) => md.push(`- ${l}`));
  else md.push('- Nothing went wrong last night.');
  md.push('', numbersLine);
  const markdown = md.join('\n');

  const h: string[] = [
    '<!DOCTYPE html>', '<html lang="en">', '<head>', '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">', '<title>Night Hire morning report</title>', '<style>',
    'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.5; color: #111; background: #f9f9f9; margin: 0; padding: 20px; }',
    '.container { max-width: 640px; margin: 0 auto; background: #fff; padding: 24px; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }',
    '.header { font-size: 0.9rem; color: #555; margin-bottom: 16px; border-bottom: 1px solid #eee; padding-bottom: 12px; }',
    '.summary { font-size: 1.1rem; font-weight: bold; margin: 16px 0; color: #222; }',
    'h2 { font-size: 1rem; color: #444; margin: 20px 0 8px; }', 'ul, ol { padding-left: 20px; margin: 0 0 16px 0; }',
    'li { margin-bottom: 6px; font-size: 0.95rem; }',
    '.numbers { font-size: 0.85rem; color: #666; margin-top: 24px; border-top: 1px solid #eee; padding-top: 12px; }',
    '</style>', '</head>', '<body>', '<div class="container">',
    `<div class="header">${escapeHtml(header)}</div>`, `<p>${escapeHtml(intro)}</p>`, `<div class="summary">${escapeHtml(summary)}</div>`,
  ];
  const list = (title: string, items: string[], ordered = false) => {
    if (!items.length) return;
    h.push(`<h2>${escapeHtml(title)}</h2>`, ordered ? '<ol>' : '<ul>', ...items.map((i) => `<li>${i}</li>`), ordered ? '</ol>' : '</ul>');
  };
  list(`Needs you (${need.length})`, need.map((v) => `<strong>${escapeHtml(v.repo)}</strong>: ${escapeHtml(needLine(v))}.`), true);
  list(`Fixed tonight (${fixed.length}); none merged, they wait for you`, fixed.map((v) => `<strong>${escapeHtml(v.repo)}</strong>: ${escapeHtml(fixedLine(v))}`));
  list(`Works for a stranger (${yes.length})`, yes.map((v) => escapeHtml(yesLine(v))));
  list('What went wrong', (wrong.length ? wrong : ['Nothing went wrong last night.']).map(escapeHtml));
  h.push(`<div class="numbers">${escapeHtml(numbersLine)}</div>`, '</div>', '</body>', '</html>');
  const html = h.join('\n');

  fs.mkdirSync(nightDir, { recursive: true });
  fs.writeFileSync(path.join(nightDir, 'morning-report.md'), markdown);
  fs.writeFileSync(path.join(nightDir, 'morning-report.html'), html);

  return {
    markdown,
    html,
    numbers: {
      setupAttempts: results.length,
      slowestSetup: { repo: slowest.repo, durationMs: slowest.durationMs, formatted: slowFmt },
      modelCalls: tirionSessions + mentorAnswers,
      cost: 0,
    },
  };
}
