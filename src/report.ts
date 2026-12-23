// Reads the night summary and builds both markdown and html morning reports.
import fs from "node:fs";
import path from "node:path";
import { readNight } from "./report/night.js";
import { letter } from "./report/letter.js";
import { page } from "./report/page.js";

export interface MorningReportInput {
  nightId: string;
  runsDir: string;
  workDir: string;
}

export interface MorningReportOutput {
  markdown: string;
  html: string;
  numbers?: any;
}

export function buildMorningReport({
  nightId,
  runsDir,
  workDir,
}: MorningReportInput): { markdown: string; html: string } {
  const n = readNight({ nightId, runsDir, workDir });
  const markdown = letter(n);
  const html = page(n);

  const outDir = path.join(runsDir, nightId);
  if (n.projects.length === 0 && n.events.some((e) => e.kind === "RESULT")) {
    throw new Error(`Night ${nightId} ran on another computer. Check the folder ${path.join(runsDir, nightId)} for the letter from that morning.`);
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "morning-report.md"), markdown, "utf8");
  fs.writeFileSync(path.join(outDir, "morning-report.html"), html, "utf8");

  return { markdown, html };
}
