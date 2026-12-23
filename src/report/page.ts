// Produces the morning letter as a self-contained HTML page.
import fs from "node:fs";
import { escapeHtml, day, clock, duration, versionName, versionList, sentence } from "./words.js";
import type { Night, Project, Check, FixRecord } from "./night.js";
import { diary } from "./diary.js";
import { count, answer, opening, gateWords, ready, problems, wentWrong, postscript } from "./story.js";

const css = fs.readFileSync(new URL("./letter.css", import.meta.url), "utf8");

export function formatText(text: string): string {
  const escaped = escapeHtml(text);
  return escaped.replace(/`([^`]+)`/g, "<code>$1</code>");
}

function renderTable(projects: Project[], filterLang: "Python" | "Node"): string {
  const filtered = projects.filter((p) =>
    p.checks.some((c) => versionName(c.result?.image).startsWith(filterLang))
  );
  if (filtered.length === 0) return "";

  const versionSet = new Set<string>();
  for (const p of filtered) {
    for (const c of p.checks) {
      const vName = versionName(c.result?.image);
      if (vName.startsWith(filterLang)) {
        versionSet.add(vName);
      }
    }
  }
  const versions = [...versionSet].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  let html = `<div class="scroll"><table><thead><tr><th scope="col">Project</th>`;
  for (const v of versions) {
    html += `<th scope="col">${escapeHtml(v)}</th>`;
  }
  html += `</tr></thead><tbody>`;

  for (const p of filtered) {
    html += `<tr><th scope="row">${escapeHtml(p.repo)}</th>`;
    for (const v of versions) {
      const check = p.checks.find((c) => versionName(c.result?.image) === v);
      if (!check) {
        html += `<td></td>`;
      } else {
        const pr = check.fix?.pr ?? check.result?.pr;
        const status = check.fix?.status;
        const resultStatus = check.result?.status;
        const hasNoSetup = (check.result?.findings ?? []).some((f: any) => f.kind === "no-setup-steps");
        const isWorks = resultStatus === "pass" && !hasNoSetup;
        const isFixed = Boolean(pr) && status !== "needs-you";
        const isWaitingCheck = status === "waiting" || check.result?.cause === "network" || check.result?.cause === "crew-error";

        if (isWorks) {
          html += `<td><span class="works">works</span></td>`;
        } else if (isFixed && pr) {
          const prText = `fixed, #${pr.number}`;
          const link = pr.url && pr.url.startsWith("https://") ? `<a href="${escapeHtml(pr.url)}">${prText}</a>` : prText;
          html += `<td><span class="fixed">${link}</span></td>`;
        } else if (isWaitingCheck) {
          html += `<td><span class="waiting">waiting</span></td>`;
        } else {
          html += `<td><span class="needs">needs you</span></td>`;
        }
      }
    }
    html += `</tr>`;
  }
  html += `</tbody></table></div>`;
  return html;
}

function renderSvg(night: Night): string {
  const events = night.events ?? [];
  const start = night.startedAt;
  const end = night.endedAt > start ? night.endedAt : start + 1;
  const durationMs = end - start;

  const label = `The night from ${clock(start)} to ${clock(end)}: ${night.firstDays} first days, ${night.tirionSessions} Tirion sessions, ${night.kills.length} planned kills`;

  let svg = `<svg viewBox="0 0 760 96" role="img" aria-label="${escapeHtml(label)}">`;
  svg += `<line x1="20" y1="74" x2="740" y2="74" stroke="var(--soft)" stroke-width="1"/>`;

  const istOffset = 5.5 * 3600_000;
  const firstIstHour = Math.ceil((start + istOffset) / 3600_000) * 3600_000 - istOffset;
  for (let t = firstIstHour; t <= end; t += 3600_000) {
    if (t < start) continue;
    const x = 20 + ((t - start) / durationMs) * 720;
    svg += `<line x1="${x}" y1="24" x2="${x}" y2="74" stroke="var(--line)" stroke-width="2"/>`;
    const timeStr = clock(t);
    svg += `<text x="${x}" y="90" text-anchor="middle">${escapeHtml(timeStr)}</text>`;
  }

  for (const ev of events) {
    if (ev.kind === "RESULT" && ev.msg) {
      const ts = Date.parse(ev.ts);
      if (Number.isNaN(ts) || ts < start || ts > end) continue;
      const x = 20 + ((ts - start) / durationMs) * 720;
      const lower = ev.msg.toLowerCase();
      let color = "";
      if (lower.startsWith("pass")) {
        color = "var(--works)";
      } else if (lower.startsWith("fail")) {
        color = "var(--needs)";
      }
      if (color) {
        svg += `<line x1="${x}" y1="54" x2="${x}" y2="74" stroke="${color}" stroke-width="2"/>`;
      }
    }
  }

  for (const ev of events) {
    if (ev.kind === "FIX" && ev.msg) {
      const ts = Date.parse(ev.ts);
      if (Number.isNaN(ts) || ts < start || ts > end) continue;
      if (ev.msg.startsWith("Tirion is fixing") || ev.msg.startsWith("Tirion gets another try")) {
        const x = 20 + ((ts - start) / durationMs) * 720;
        svg += `<line x1="${x}" y1="38" x2="${x}" y2="74" stroke="var(--fixed)" stroke-width="2"/>`;
      }
    }
  }

  let lastTextX = -999;
  for (const ev of events) {
    if (ev.kind === "CHAOS") {
      const ts = Date.parse(ev.ts);
      if (Number.isNaN(ts) || ts < start || ts > end) continue;
      const x = 20 + ((ts - start) / durationMs) * 720;
      svg += `<line x1="${x}" y1="18" x2="${x}" y2="74" stroke="var(--kill)" stroke-width="2"/>`;
      if (x - lastTextX >= 60) {
        svg += `<text x="${x}" y="12" text-anchor="middle" fill="var(--kill)">kill -9</text>`;
        lastTextX = x;
      }
    }
  }

  svg += `</svg>`;
  return svg;
}

export function page(night: Night): string {
  const startDateStr = day(night.startedAt);
  const startClockStr = clock(night.startedAt);
  const endClockStr = clock(night.endedAt);
  let headerTimeStr = `${startDateStr}, ${startClockStr} to ${endClockStr} IST`;
  if (night.running) {
    headerTimeStr += ", still running";
  }

  const worksProjectsList = count(night, "works");
  const fixedProjectsList = count(night, "fixed");
  const needsProjectsList = count(night, "needs you");
  const waitingProjectsList = count(night, "waiting");

  let html = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Morning letter, ${escapeHtml(startDateStr)}</title>\n<style>\n${css}\n</style>\n</head>\n<body>\n<main>\n`;

  html += `<header><span><b>Night Hire</b> · morning letter</span><span>${escapeHtml(headerTimeStr)}</span></header>\n`;

  html += `<div class="letter">\n`;
  html += `<h1>Good morning,</h1>\n`;
  html += `<p>${formatText(opening(night))}</p>\n`;
  html += `<p><b>Can a stranger run it today? ${escapeHtml(answer(night))}</b></p>\n`;
  html += `</div>\n`;

  html += `<ul class="answer">\n`;
  html += `<li class="works"><b>${worksProjectsList.length}</b> yes</li>\n`;
  html += `<li class="fixed"><b>${fixedProjectsList.length}</b> fixed tonight, for you to review</li>\n`;
  html += `<li class="needs"><b>${needsProjectsList.length}</b> need you</li>\n`;
  if (waitingProjectsList.length > 0) {
    html += `<li class="waiting"><b>${waitingProjectsList.length}</b> waiting for Tirion</li>\n`;
  }
  html += `</ul>\n`;

  const pythonTable = renderTable(night.projects ?? [], "Python");
  if (pythonTable) {
    html += pythonTable;
  }
  const nodeTable = renderTable(night.projects ?? [], "Node");
  if (nodeTable) {
    html += nodeTable;
  }

  const readyProjects = (night.projects ?? []).flatMap(ready);
  if (readyProjects.length > 0) {
    html += `<h2>Ready for your review (${readyProjects.length})</h2>\n`;
    html += `<p class="intro">I got stuck here. Tirion changed the project on a branch, and brand-new new hires tried again. Nothing is merged: that is your call.</p>\n`;
    html += `<ul>\n`;
    for (const r of readyProjects) {
      const pText = r.proof ? r.proof.charAt(0).toUpperCase() + r.proof.slice(1) : "";
      const link = r.url && r.url.startsWith("https://") ? `<a href="${escapeHtml(r.url)}">#${r.number}</a>` : `#${r.number}`;
      html += `<li><b>${escapeHtml(r.repo)}</b> ${link}: ${formatText(r.what)}. ${formatText(sentence(pText))}</li>\n`;
    }
    html += `</ul>\n`;
  }

  const firstTickets = (night.tickets ?? []).filter((t) => t.pr && t.ticket);
  if (firstTickets.length > 0) {
    html += `<h2>First tickets (${firstTickets.length})</h2>\n`;
    html += `<p class="intro">These projects set up fine, so I picked up a small problem SonarQube had reported.</p>\n`;
    html += `<ul>\n`;
    for (const t of firstTickets) {
      const ticket = t.ticket!;
      const gateStr = gateWords(t.gate);
      const link = t.pr!.url && t.pr!.url.startsWith("https://") ? `<a href="${escapeHtml(t.pr!.url)}">#${t.pr!.number}</a>` : `#${t.pr!.number}`;
      html += `<li><b>${escapeHtml(t.repo)}</b> ${link}: ${formatText(ticket.message)} (<code>${escapeHtml(ticket.file)}</code>). ${escapeHtml(gateStr)}.</li>\n`;
    }
    html += `</ul>\n`;
  }

  const needsYouItems: string[] = [];
  for (const s of night.secrets ?? []) {
    for (const place of s.places) {
      needsYouItems.push(`<b>${escapeHtml(s.repo)}</b>: SonarQube found a password or key in the code (${escapeHtml(place)}). Change it, then take it out of the code.`);
    }
  }
  for (const p of needsProjectsList) {
    const probs = problems(p);
    for (const prob of probs) {
      needsYouItems.push(`<b>${escapeHtml(p.repo)}</b>: ${formatText(prob)}`);
    }
  }
  if (needsYouItems.length > 0) {
    html += `<h2>Needs you (${needsYouItems.length})</h2>\n`;
    html += `<ol>\n`;
    for (const item of needsYouItems) {
      html += `<li>${item}</li>\n`;
    }
    html += `</ol>\n`;
  }

  if (waitingProjectsList.length > 0) {
    let waitingItems: { repo: string; text: string }[] = [];
    for (const p of waitingProjectsList) {
      const probs = problems(p);
      for (const prob of probs) {
        waitingItems.push({ repo: p.repo, text: prob });
      }
    }
    html += `<h2>Waiting for Tirion (${waitingItems.length})</h2>\n`;
    html += `<p class="intro">Nothing for you to do.</p>\n`;
    html += `<ul>\n`;
    for (const item of waitingItems) {
      html += `<li><b>${escapeHtml(item.repo)}</b>: ${formatText(item.text)}</li>\n`;
    }
    html += `</ul>\n`;
  }

  if (worksProjectsList.length > 0) {
    html += `<h2>Works for a stranger (${worksProjectsList.length})</h2>\n`;
    html += `<ul>\n`;
    for (const p of worksProjectsList) {
      const vList = versionList((p.checks ?? []).map((c) => c.result?.image));
      html += `<li>${escapeHtml(p.repo)} (${escapeHtml(vList)})</li>\n`;
    }
    html += `</ul>\n`;
  }

  html += `<h2>How the night went</h2>\n`;
  html += renderSvg(night);
  html += `<ul class="legend">\n`;
  html += `<li><i style="background: var(--works)"></i>got through</li>\n`;
  html += `<li><i style="background: var(--needs)"></i>got stuck</li>\n`;
  html += `<li><i style="background: var(--fixed)"></i>Tirion at work</li>\n`;
  if ((night.kills ?? []).length > 0) {
    html += `<li><i style="background: var(--kill)"></i>killed on purpose</li>\n`;
  }
  html += `</ul>\n`;

  const diaryEntries = diary(night);
  if (diaryEntries.length > 0) {
    html += `<ul class="diary">`;
    for (const entry of diaryEntries) {
      html += `<li><time>${escapeHtml(entry.time)}</time><span>${formatText(entry.text)}</span></li>`;
    }
    html += `</ul>`;
  }

  const wrongLines = wentWrong(night);
  html += `<h2>What went wrong</h2>\n`;
  html += `<ul>\n`;
  for (const line of wrongLines) {
    html += `<li>${formatText(line)}</li>\n`;
  }
  html += `</ul>\n`;

  html += `<div class="letter">\n`;
  html += `<p>See you tonight,<br>your new hire</p>\n`;
  const ps = postscript(night);
  if (ps) {
    html += `<p>${formatText(ps)}</p>\n`;
  }
  html += `</div>\n`;

  const totalFirstDays = night.firstDays ?? 0;
  const firstDaysStr = totalFirstDays === 1 ? "1 first day" : `${totalFirstDays} first days`;
  const slowestRepo = night.slowest ? `${night.slowest.repo}, ${duration(night.slowest.ms)}` : "none";
  const tirionSess = night.tirionSessions ?? 0;
  html += `<footer>${firstDaysStr} · slowest: ${escapeHtml(slowestRepo)} · ${tirionSess} Tirion sessions · model bill: $0 (free tiers) · every line of the night log is chained by hash: <code>npx tsx src/cli.ts verify</code> checks it</footer>\n`;

  html += `</main>\n</body>\n</html>`;
  return html;
}
