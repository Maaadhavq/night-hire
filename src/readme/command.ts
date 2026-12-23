// Parses a single README code-block line into a Linux shell command, or null if it is not one.
import type { Command } from "./types.js";

export const WINDOWS_FENCES = new Set(["powershell", "pwsh", "ps1", "cmd", "bat"]);

const TRUSTED_FENCES = new Set(["bash", "sh", "shell", "console", "zsh", ...WINDOWS_FENCES]);

const KNOWN_COMMANDS = new Set([
  "pip",
  "pip3",
  "python",
  "python3",
  "py",
  "uv",
  "poetry",
  "pipenv",
  "conda",
  "npm",
  "npx",
  "yarn",
  "pnpm",
  "node",
  "git",
  "cd",
  "source",
  ".",
  "export",
  "cp",
  "copy",
  "mv",
  "mkdir",
  "make",
  "docker",
  "docker-compose",
  "podman",
  "uvicorn",
  "gunicorn",
  "flask",
  "streamlit",
  "pytest",
  "jupyter",
  "alembic",
  "curl",
  "wget",
  "chmod",
  "bash",
  "sh",
  "sudo",
  "apt",
  "apt-get",
  "brew",
  "ruff",
  "ollama",
]);

const EXE_BINARIES = new Set(["python.exe", "pip.exe", "node.exe", "npm.exe"]);
const RUN_WRAPPERS = new Set(["uv", "poetry", "pipenv"]);
const PKG_MANAGERS = new Set(["npm", "pnpm", "yarn"]);
const PKG_DIR_FLAGS = new Set(["--prefix", "-C", "--cwd"]);
const BOX_CHARS = new Set([..."─│┌┐└┘├┤┬┴┼═║╔╗╚╝"]);
const DIAGRAM_SOLO_CHARS = new Set([..."|+\\/v^ "]);

// Strips a leading environment tag like "(venv) " if present.
function stripEnvTag(line: string): string {
  const match = /^\([A-Za-z0-9._-]+\)\s+/.exec(line);
  return match ? line.slice(match[0].length) : line;
}

// Removes a shell prompt prefix and reports whether a prompt or Windows prompt was found.
export function stripPrompt(line: string): { cmd: string; prompted: boolean; windows: boolean } {
  const rest = stripEnvTag(line.trimStart());

  const psDrive = /^PS\s+[A-Za-z]:[^>]*>\s*/.exec(rest);
  if (psDrive) {
    return { cmd: rest.slice(psDrive[0].length), prompted: true, windows: true };
  }
  const psBare = /^PS>\s*/.exec(rest);
  if (psBare) {
    return { cmd: rest.slice(psBare[0].length), prompted: true, windows: true };
  }
  const winDrive = /^[A-Za-z]:\\[^>]*>\s*/.exec(rest);
  if (winDrive) {
    return { cmd: rest.slice(winDrive[0].length), prompted: true, windows: true };
  }

  const userHost = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+(?::[^$]*)?\$\s+/.exec(rest);
  if (userHost) {
    return { cmd: rest.slice(userHost[0].length), prompted: true, windows: false };
  }
  if (rest.startsWith("$ ")) {
    return { cmd: rest.slice(2).trimStart(), prompted: true, windows: false };
  }
  if (rest.startsWith("> ")) {
    return { cmd: rest.slice(2).trimStart(), prompted: false, windows: false };
  }
  return { cmd: rest, prompted: false, windows: false };
}

// Splits an unquoted trailing # comment from a command line.
export function splitComment(line: string): { cmd: string; comment: string } {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "#" && !inSingle && !inDouble) {
      const atBoundary = i === 0 || line[i - 1] === " " || line[i - 1] === "\t";
      if (atBoundary) {
        return { cmd: line.slice(0, i).trim(), comment: line.slice(i).trimEnd() };
      }
    }
  }
  return { cmd: line.trim(), comment: "" };
}

// Translates a single &&-segment from Windows syntax to Linux syntax.
function translateSegment(segment: string): { text: string; changed: boolean } {
  const trimmed = segment.trim();
  let changed = false;
  let out = trimmed;

  const activateRe = /^(?:(?:&|source|\.|call)\s+)?([A-Za-z0-9._\\/-]+)[\\/]Scripts[\\/]activate(?:\.bat|\.ps1)?$/i;
  const activateMatch = activateRe.exec(out);
  if (activateMatch) {
    const venv = activateMatch[1].replaceAll("\\", "/");
    return { text: `. ${venv}/bin/activate`, changed: true };
  }

  const scriptsBinRe = /^([A-Za-z0-9._\\/-]+)[\\/]Scripts[\\/]([A-Za-z0-9._-]+?)(?:\.exe)?(?=\s|$)/i;
  const scriptsBinMatch = scriptsBinRe.exec(out);
  if (scriptsBinMatch) {
    const venv = scriptsBinMatch[1].replaceAll("\\", "/");
    const bin = scriptsBinMatch[2];
    out = `${venv}/bin/${bin}${out.slice(scriptsBinMatch[0].length)}`;
    changed = true;
  }

  if (out.startsWith("$env:")) {
    const envMatch = /^\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*/.exec(out);
    if (envMatch) {
      out = `export ${envMatch[1]}=${out.slice(envMatch[0].length)}`;
      changed = true;
    }
  }

  const words = out.split(" ");
  if (words[0] === "py" && words.length > 1) {
    const hasVersionFlag = /^-\d+(?:\.\d+)?$/.test(words[1]);
    const restWords = hasVersionFlag ? words.slice(2) : words.slice(1);
    out = ["python", ...restWords].join(" ");
    changed = true;
  } else if (words[0] === "copy" && words.length > 1) {
    words[0] = "cp";
    out = words.join(" ");
    changed = true;
  }

  return { text: out, changed };
}

// Converts Windows path-only words to forward slashes and strips .exe on known binaries.
function normalizeWindowsWords(segment: string): string {
  const words = segment.split(" ");
  if (words[0] && EXE_BINARIES.has(words[0].toLowerCase())) {
    words[0] = words[0].slice(0, -4);
  }
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.includes("\\") && /^[A-Za-z0-9._~:\\/-]+$/.test(word)) {
      words[i] = word.replaceAll("\\", "/");
    }
  }
  return words.join(" ");
}

// Translates Windows shell spellings in a command to their Linux equivalents.
export function translateWindows(cmd: string, windowsLine: boolean): string {
  const parts = cmd.split(" && ");
  let anyChanged = false;
  const translated = parts.map((part) => {
    const res = translateSegment(part);
    if (res.changed) {
      anyChanged = true;
    }
    return res.text;
  });

  if (!anyChanged && !windowsLine) {
    return cmd;
  }
  return translated.map(normalizeWindowsWords).join(" && ");
}

// Returns the last command segment after any unquoted && or ; separator.
function lastCommandSegment(cmd: string): string {
  let inSingle = false;
  let inDouble = false;
  let lastSplit = 0;

  for (let i = 0; i < cmd.length; i += 1) {
    const ch = cmd[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble) {
      if (ch === ";") {
        lastSplit = i + 1;
      } else if (ch === "&" && cmd[i + 1] === "&") {
        lastSplit = i + 2;
        i += 1;
      }
    }
  }
  return cmd.slice(lastSplit).trim();
}

// Strips env assignments, runner wrappers, venv paths, python versions, and dir flags.
export function coreCommand(cmd: string): string {
  let words = lastCommandSegment(cmd).split(" ").filter(Boolean);

  while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
    words = words.slice(1);
  }

  if (words.length > 2 && RUN_WRAPPERS.has(words[0]) && words[1] === "run") {
    words = words.slice(2);
  }

  if (words[0]?.includes("/bin/")) {
    const binIdx = words[0].lastIndexOf("/bin/");
    const binName = words[0].slice(binIdx + 5);
    if (binName) {
      words[0] = binName;
    }
  }

  if (words[0] === "python3" || /^python3\.\d+$/.test(words[0] ?? "")) {
    words[0] = "python";
  }

  if (words.length > 2 && PKG_MANAGERS.has(words[0])) {
    if (PKG_DIR_FLAGS.has(words[1]) && words.length > 3) {
      words = [words[0], ...words.slice(3)];
    } else if (words[1].startsWith("--prefix=") || words[1].startsWith("--cwd=")) {
      words = [words[0], ...words.slice(2)];
    }
  }

  return words.join(" ");
}

// Checks whether a command starts with a known CLI, ./script, or .../bin/tool.
export function isKnownCommand(cmd: string): boolean {
  const first = cmd.trim().split(" ")[0] ?? "";
  if (!first) {
    return false;
  }
  if (KNOWN_COMMANDS.has(first) || /^python3\.\d+$/.test(first)) {
    return true;
  }
  if (first.startsWith("./")) {
    return true;
  }
  return first.includes("/bin/") && !first.endsWith("/bin/");
}

// Detects ASCII diagrams, arrows, box-drawing characters, and connector-only lines.
function isDiagram(line: string): boolean {
  if (line.includes("-->") || line.includes("<--")) {
    return true;
  }
  if (line.startsWith("[") && !line.startsWith("[ ") && line.includes("]")) {
    return true;
  }
  let onlyDiagramChars = true;
  for (const ch of line) {
    if (BOX_CHARS.has(ch)) {
      return true;
    }
    if (!DIAGRAM_SOLO_CHARS.has(ch)) {
      onlyDiagramChars = false;
    }
  }
  return onlyDiagramChars;
}

// Detects file-tree entries like "app/", "config.py", or "src/main.ts".
function isFileTreeLine(cmd: string): boolean {
  if (isKnownCommand(cmd)) {
    return false;
  }
  const first = cmd.split(" ")[0] ?? "";
  if (first.endsWith("/") || first.includes("/")) {
    return true;
  }
  return /^[A-Za-z0-9._-]+\.[A-Za-z0-9]{1,6}$/.test(first);
}

// Parses one code-block line into a Command, or null when it is not a runnable command.
export function readCommand(text: string, lang: string): Command | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return null;
  }

  const { cmd: unprompted, prompted, windows } = stripPrompt(trimmed);
  const { cmd, comment } = splitComment(unprompted);
  if (!cmd || isDiagram(cmd)) {
    return null;
  }

  const normLang = lang.trim().toLowerCase();
  const windowsLine = windows || WINDOWS_FENCES.has(normLang);
  const command = translateWindows(cmd, windowsLine);
  const translated = command !== cmd;

  if (!TRUSTED_FENCES.has(normLang)) {
    if (normLang === "") {
      if (!prompted && !isKnownCommand(command)) {
        return null;
      }
    } else if (!isKnownCommand(command)) {
      return null;
    }
  }

  if (isFileTreeLine(command)) {
    return null;
  }

  return { command, comment, translated };
}
