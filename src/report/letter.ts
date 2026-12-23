// Produces the morning letter as Markdown from a Night summary.
import { day, clock, duration, versionName, versionList, sentence } from "./words.js";
import type { Night } from "./night.js";
import { count, answer, opening, gateWords, ready, problems, wentWrong, postscript } from "./story.js";
import { diary } from "./diary.js";

export function letter(night: Night): string {
  const startDateStr = day(night.startedAt);
  const startClockStr = clock(night.startedAt);
  const endClockStr = clock(night.endedAt);
  const durStr = duration(night.endedAt - night.startedAt);

  let italicLine = `*Night Hire · ${startDateStr} · worked ${startClockStr} to ${endClockStr} IST (${durStr})`;
  if (night.running) {
    italicLine += ", still running";
  }
  italicLine += "*";

  const greeting = "Good morning,";
  const op = opening(night);
  const ans = `**Can a stranger run it today? ${answer(night)}**`;

  const sections: string[] = [];

  // 1. Ready for your review
  const readyProjects = (night.projects ?? []).flatMap(ready);
  if (readyProjects.length > 0) {
    let sec = `### Ready for your review (${readyProjects.length})\nI got stuck here. Tirion changed the project on a branch, and brand-new new hires tried again. Nothing is merged: that is your call.\n`;
    for (const r of readyProjects) {
      const pText = r.proof ? r.proof.charAt(0).toUpperCase() + r.proof.slice(1) : "";
      sec += `\n- **${r.repo}** [#${r.number}](${r.url}): ${r.what}. ${sentence(pText)}`;
    }
    sections.push(sec);
  }

  // 2. First tickets
  const firstTickets = (night.tickets ?? []).filter((t) => t.pr && t.ticket);
  if (firstTickets.length > 0) {
    let sec = `### First tickets (${firstTickets.length})\nThese projects set up fine, so I picked up a small problem SonarQube had reported.\n`;
    for (const t of firstTickets) {
      const ticket = t.ticket!;
      const gateStr = gateWords(t.gate);
      sec += `\n- **${t.repo}** [#${t.pr!.number}](${t.pr!.url}): ${ticket.message} (\`${ticket.file}\`). ${gateStr}.`;
    }
    sections.push(sec);
  }

  // 3. Needs you
  const needsYouItems: string[] = [];
  for (const s of night.secrets ?? []) {
    for (const place of s.places) {
      needsYouItems.push(`**${s.repo}**: SonarQube found a password or key in the code (${place}). Change it, then take it out of the code.`);
    }
  }

  const needsYouProjects = count(night, "needs you");
  for (const p of needsYouProjects) {
    const probs = problems(p);
    for (const prob of probs) {
      needsYouItems.push(`**${p.repo}**: ${prob}`);
    }
  }

  if (needsYouItems.length > 0) {
    let sec = `### Needs you (${needsYouItems.length})`;
    needsYouItems.forEach((item, idx) => {
      sec += `\n${idx + 1}. ${item}`;
    });
    sections.push(sec);
  }

  // 4. Waiting for Tirion
  const waitingProjects = count(night, "waiting");
  if (waitingProjects.length > 0) {
    let waitingItems: { repo: string; text: string }[] = [];
    for (const p of waitingProjects) {
      const probs = problems(p);
      for (const prob of probs) {
        waitingItems.push({ repo: p.repo, text: prob });
      }
    }
    let sec = `### Waiting for Tirion (${waitingItems.length})\nNothing for you to do.\n`;
    for (const item of waitingItems) {
      sec += `\n- **${item.repo}**: ${item.text}`;
    }
    sections.push(sec);
  }

  // 5. Works for a stranger
  const worksProjects = count(night, "works");
  if (worksProjects.length > 0) {
    let sec = `### Works for a stranger (${worksProjects.length})`;
    for (const p of worksProjects) {
      const vList = versionList((p.checks ?? []).map((c) => c.result?.image));
      sec += `\n- ${p.repo} (${vList})`;
    }
    sections.push(sec);
  }

  // 6. The night, hour by hour (diary)
  const diaryEntries = diary(night);
  if (diaryEntries.length > 0) {
    let sec = `### The night, hour by hour`;
    for (const entry of diaryEntries) {
      sec += `\n- ${entry.time} ${entry.text}`;
    }
    sections.push(sec);
  }

  // 7. What went wrong (always there)
  const wrongLines = wentWrong(night);
  let wrongSec = `### What went wrong`;
  for (const line of wrongLines) {
    wrongSec += `\n- ${line}`;
  }
  sections.push(wrongSec);

  // 8. The night in numbers (always there)
  const totalFirstDays = night.firstDays ?? 0;
  const firstDaysStr = totalFirstDays === 1 ? "1 first day" : `${totalFirstDays} first days`;
  const slowestRepo = night.slowest ? `${night.slowest.repo}, ${duration(night.slowest.ms)}` : "none";
  const tirionSess = night.tirionSessions ?? 0;
  const mentorAns = night.mentorAnswers ?? 0;
  const numbersSec = `### The night in numbers\n${firstDaysStr} · slowest: ${slowestRepo} · Tirion sessions: ${tirionSess} · Mentor model answers: ${mentorAns} · model bill: $0 (free tiers)`;
  sections.push(numbersSec);

  let fullText = `${italicLine}\n\n${greeting}\n\n${op}\n\n${ans}\n\n` + sections.join("\n\n") + `\n\nSee you tonight,\nyour new hire`;

  const ps = postscript(night);
  if (ps) {
    fullText += `\n\n${ps}`;
  }

  return fullText;
}
