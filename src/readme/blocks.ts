// Parses README files into code lines, prose, numbered commands, and settings file copy commands.
import { readCommand } from "./command.js";
import { WINDOWS_FENCES } from "./command.js";
import type { CodeLine, Command } from "./types.js";

interface RawBlock {
  blockNumber: number;
  lang: string;
  headings: string[];
  intro: string;
  rawLines: string[];
}

function parseReadme(readme: string): { blocks: RawBlock[]; proseLines: string[] } {
  const lines = readme.split(/\r?\n/);
  const headingLevels: Record<number, string> = {};
  let lastTextLine = "";
  let activeBlock: {
    lang: string;
    char: string;
    len: number;
    headings: string[];
    intro: string;
    rawLines: string[];
  } | null = null;
  const blocks: RawBlock[] = [];
  let blockCounter = 0;
  const proseLines: string[] = [];

  for (const line of lines) {
    const trimmedLine = line.trim();

    if (activeBlock) {
      const closeMatch = /^\s*(~{3,}|`{3,})\s*$/.exec(line);
      if (closeMatch && closeMatch[1][0] === activeBlock.char && closeMatch[1].length >= activeBlock.len) {
        blockCounter += 1;
        blocks.push({
          blockNumber: blockCounter,
          lang: activeBlock.lang,
          headings: [...activeBlock.headings],
          intro: activeBlock.intro,
          rawLines: activeBlock.rawLines,
        });
        activeBlock = null;
        lastTextLine = "";
      } else {
        activeBlock.rawLines.push(line);
      }
      continue;
    }

    const openMatch = /^\s{0,99}(~{3,99}|`{3,99})(.*)$/.exec(line);
    if (openMatch) {
      const char = openMatch[1][0];
      const len = openMatch[1].length;
      const rest = openMatch[2].trim();
      const langToken = rest ? rest.split(/\s+/)[0].toLowerCase() : "";

      const currentHeadings: string[] = [];
      const sortedLevels = Object.keys(headingLevels).map((k) => Number.parseInt(k, 10)).sort((a, b) => a - b);
      for (const lvl of sortedLevels) {
        currentHeadings.push(headingLevels[lvl]);
      }

      activeBlock = {
        lang: langToken,
        char,
        len,
        headings: currentHeadings,
        intro: lastTextLine,
        rawLines: [],
      };
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(\S.*)$/.exec(trimmedLine);
    if (headingMatch) {
      const lvl = headingMatch[1].length;
      const title = headingMatch[2].trim();
      const keys = Object.keys(headingLevels).map((k) => Number.parseInt(k, 10));
      for (const k of keys) {
        if (k >= lvl) {
          delete headingLevels[k];
        }
      }
      headingLevels[lvl] = title;
      lastTextLine = "";
      proseLines.push(line);
      continue;
    }

    if (trimmedLine === "") {
      proseLines.push(line);
      continue;
    }

    lastTextLine = line;
    proseLines.push(line);
  }

  if (activeBlock) {
    blockCounter += 1;
    blocks.push({
      blockNumber: blockCounter,
      lang: activeBlock.lang,
      headings: [...activeBlock.headings],
      intro: activeBlock.intro,
      rawLines: activeBlock.rawLines,
    });
  }

  return { blocks, proseLines };
}

function isAlternativeIntro(intro: string): boolean {
  const cleaned = intro.replace(/^[#*_>\-\s]+/, "").trim();
  return /^(?:or|alternatively|optional|optionally)\b/i.test(cleaned);
}

function isAlternativeComment(commentText: string): boolean {
  const cleaned = commentText.replace(/^#+\s*/, "").trim();
  return /^(?:or|alternatively|optional|optionally)\b/i.test(cleaned);
}

function processHereDoc(raw: string[], startIndex: number, delimiter: string): { lines: string[]; nextIndex: number } {
  const hereLines = [raw[startIndex].trimEnd()];
  let i = startIndex + 1;
  while (i < raw.length) {
    const subLine = raw[i];
    hereLines.push(subLine);
    if (subLine.trim() === delimiter) {
      i += 1;
      break;
    }
    i += 1;
  }
  return { lines: hereLines, nextIndex: i };
}

function processContinuations(raw: string[], startIndex: number, suffix: string): { command: string; nextIndex: number } {
  let commandLines = [raw[startIndex].trimEnd()];
  let i = startIndex + 1;
  while (i < raw.length && commandLines[commandLines.length - 1].endsWith(suffix)) {
    const prev = commandLines[commandLines.length - 1];
    commandLines[commandLines.length - 1] = prev.slice(0, prev.length - suffix.length).trimEnd();
    const nextLine = raw[i].trim();
    if (nextLine) {
      commandLines.push(nextLine);
    }
    i += 1;
  }
  return { command: commandLines.join(" ").trim(), nextIndex: i };
}

function processBlockLines(block: RawBlock): CodeLine[] {
  const isWindows = WINDOWS_FENCES.has(block.lang.toLowerCase());
  const baseAlternative = isAlternativeIntro(block.intro);
  let currentAlternative = baseAlternative;

  const result: CodeLine[] = [];
  const raw = block.rawLines;
  let i = 0;

  while (i < raw.length) {
    const line = raw[i];
    const trimmed = line.trim();

    if (trimmed === "") {
      currentAlternative = baseAlternative;
      i += 1;
      continue;
    }

    if (trimmed.startsWith("#")) {
      currentAlternative = baseAlternative || isAlternativeComment(trimmed);
      result.push({
        text: trimmed,
        lang: block.lang,
        block: block.blockNumber,
        headings: block.headings,
        intro: block.intro,
        alternative: currentAlternative,
      });
      i += 1;
      continue;
    }

    const hereDocMatch = !isWindows && /<<-?\s*['"]?([A-Za-z0-9_-]+)['"]?\s*$/.exec(trimmed);
    if (hereDocMatch) {
      const res = processHereDoc(raw, i, hereDocMatch[1]);
      result.push({
        text: res.lines.join("\n"),
        lang: block.lang,
        block: block.blockNumber,
        headings: block.headings,
        intro: block.intro,
        alternative: currentAlternative,
      });
      i = res.nextIndex;
      continue;
    }

    const suffix = isWindows ? " `" : " \\";
    const res = processContinuations(raw, i, suffix);
    if (res.command !== "") {
      result.push({
        text: res.command,
        lang: block.lang,
        block: block.blockNumber,
        headings: block.headings,
        intro: block.intro,
        alternative: currentAlternative,
      });
    }
    i = res.nextIndex;
  }

  return result;
}

export function codeLines(readme: string): CodeLine[] {
  const { blocks } = parseReadme(readme);
  const lines: CodeLine[] = [];
  for (const block of blocks) {
    lines.push(...processBlockLines(block));
  }
  return lines;
}

export function prose(readme: string): string {
  const { proseLines } = parseReadme(readme);
  return proseLines.join("\n");
}

export function numberedCommands(readme: string): Command[] {
  const { blocks, proseLines } = parseReadme(readme);
  if (blocks.length > 0) {
    return [];
  }

  const results: Command[] = [];
  const numRegex = /^\s{0,99}\d{1,9}[.)]\s{1,99}(.*)$/;
  const codeRegex = /`([^`]+)`/g;

  for (const line of proseLines) {
    const numMatch = numRegex.exec(line);
    if (!numMatch) {
      continue;
    }
    const textAfter = numMatch[1];
    let codeMatch: RegExpExecArray | null;
    while ((codeMatch = codeRegex.exec(textAfter)) !== null) {
      const codeSnippet = codeMatch[1].trim();
      const words = codeSnippet.split(/\s+/);
      if (words.length >= 2) {
        const cmd = readCommand(codeSnippet, "bash");
        if (cmd !== null) {
          results.push(cmd);
        }
      }
    }
  }

  return results;
}

export function envFileCommand(readme: string): string | null {
  const text = prose(readme);
  const regex = /\b(?:copy|rename|duplicate)\b[^.!?\n]{0,99}?(`?[\w.-]{1,99}(?:example|sample|template|env)[\w.-]{0,99}`?)[^.!?\n]{0,99}?\b(?:to|as)\s{1,9}(`?[\w.-]{1,99}`?)/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const src = match[1].replaceAll("`", "").trim();
    const target = match[2].replaceAll("`", "").trim();

    if (src.toLowerCase() === target.toLowerCase()) {
      continue;
    }
    if (target.length > ".env".length) {
      continue;
    }
    return `cp ${src} ${target}`;
  }
  return null;
}
