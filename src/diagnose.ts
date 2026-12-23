// The Mentor's rule table: diagnoses why a setup failed from output text.
import { createHash } from "node:crypto";
import { failingPackage } from "./pypi.js";

export interface Diagnosis {
  cause: string;
  fixKind: string;
  fingerprint: string;
  confident: boolean;
  summary: string;
}

export interface DiagnoseParams {
  repo: string;
  step: string;
  stdoutTail: string;
  stderrTail: string;
  errors?: string;
  timedOut?: boolean;
  findings?: string[];
}

const NETWORK_WORDS = [
  "temporary failure in name resolution",
  "nameresolutionerror",
  "newconnectionerror",
  "readtimeouterror",
  "connecttimeouterror",
  "incompleteread",
  "connection reset",
  "connection timed out",
  "network is unreachable",
  "etimedout",
  "econnreset",
  "eai_again",
  "could not resolve host",
  "error sending request for url"
];

function hasNetworkWords(text: string): boolean {
  const lower = text.toLowerCase();
  return NETWORK_WORDS.some((w) => lower.includes(w));
}

function getLastStdoutLine(stdoutTail: string): string {
  const lines = stdoutTail.split("\n").map((l) => l.trimEnd()).filter((l) => l.length > 0);
  return lines.length > 0 ? lines[lines.length - 1] : "";
}

interface Rule {
  cause: string;
  fixKind: string;
  match(line: string, fullText: string): { summary: string } | null;
}

const rules: Rule[] = [
  {
    cause: "unreadable-command",
    fixKind: "infra",
    match(line) {
      const lower = line.toLowerCase();
      if (
        lower.includes("syntax error near unexpected token") ||
        lower.includes("syntax error: unexpected") ||
        lower.includes("unexpected eof while looking for")
      ) {
        return { summary: "The crew misread one of the README's commands: our reader's mistake, not the repo's." };
      }
      return null;
    }
  },
  {
    cause: "no-wheel-for-python",
    fixKind: "code",
    match(line, fullText) {
      const lower = line.toLowerCase();
      if (
        lower.includes("failed to build") ||
        lower.includes("requires a different python") ||
        lower.includes("no matching distribution found") ||
        lower.includes("maturin") ||
        lower.includes("pg_config executable not found") ||
        lower.includes("metadata-generation-failed")
      ) {
        const pkg = failingPackage(fullText);
        const summary = pkg
          ? `A pinned version of ${pkg} has no ready-made build for this Python.`
          : "A pinned package has no ready-made build for this Python.";
        return { summary };
      }
      return null;
    }
  },
  {
    cause: "missing-system-library",
    fixKind: "doc",
    match(line) {
      const lower = line.toLowerCase();
      if (lower.includes("cannot open shared object file")) {
        const idx = lower.indexOf("cannot open shared object file");
        const prefix = line.slice(0, idx);
        const m = /([\w.-]{1,99}\.so(?:\.\d{1,9}){0,9})/.exec(prefix) || /([\w.-]{1,99}):/.exec(prefix);
        if (!m) return null;
        const x = m[1];
        return { summary: `Setup needs the system library \`${x}\`, which a clean machine doesn't have.` };
      }
      if (lower.includes("no such file") && lower.includes("fatal error:")) {
        const m = /fatal error:\s*([A-Za-z0-9_.-]+\.h)/i.exec(line);
        if (!m) return null;
        const x = m[1];
        return { summary: `Setup needs the system library \`${x}\`, which a clean machine doesn't have.` };
      }
      if (lower.includes("command 'gcc' failed") || lower.includes("error: command 'x86_64-linux-gnu-gcc'")) {
        return { summary: "Setup compiles code, and a clean machine has no compiler." };
      }
      return null;
    }
  },
  {
    cause: "command-not-found",
    fixKind: "doc",
    match(line) {
      const lower = line.toLowerCase();
      if (lower.includes("404 page: not found")) return null;

      let x: string | null = null;
      if (lower.includes("failed to run command")) {
        const m = /failed to run command ['‘’]([^'‘’]+)['‘’]/i.exec(line);
        if (m) x = m[1];
      } else if (lower.includes("command not found")) {
        const idx = lower.indexOf("command not found");
        const prefix = line.slice(0, idx).trim();
        const m = /([^\s:]{1,200})$/.exec(prefix);
        if (m) x = m[1];
      } else if (lower.includes(": not found")) {
        const idx = lower.indexOf(": not found");
        const prefix = line.slice(0, idx);
        const parts = prefix.split(":");
        x = parts[parts.length - 1].trim();
      }

      if (x) {
        if (x.includes("/")) {
          return { summary: `The README runs \`${x}\`, but no earlier step creates it on a clean machine.` };
        } else {
          return { summary: `The README uses \`${x}\`, which a clean machine doesn't have, and never says to install it.` };
        }
      }
      return null;
    }
  },
  {
    cause: "module-not-found",
    fixKind: "code",
    match(line) {
      const lower = line.toLowerCase();
      let x: string | null = null;
      if (lower.includes("no module named")) {
        const m = /no module named\s+['"]?([A-Za-z0-9_.-]+)['"]?/i.exec(line);
        if (m) x = m[1];
      } else if (lower.includes("cannot find module")) {
        const m = /cannot find module\s+['"]?([A-Za-z0-9_.-]+)['"]?/i.exec(line);
        if (m) x = m[1];
      }
      if (x) {
        return { summary: `The code imports \`${x}\`, which the project's requirements don't install.` };
      }
      return null;
    }
  },
  {
    cause: "needs-database",
    fixKind: "needs-you",
    match(line) {
      const lower = line.toLowerCase();
      if (
        (lower.includes("connection to server at") && lower.includes("failed")) ||
        lower.includes("could not connect to server") ||
        lower.includes("can't connect to mysql") ||
        ((lower.includes("econnrefused") || lower.includes("connection refused")) && (lower.includes("5432") || lower.includes("3306") || lower.includes("6379") || lower.includes("27017"))) ||
        lower.includes("psycopg.operationalerror") ||
        lower.includes("psycopg2.") ||
        lower.includes("redis.exceptions.connectionerror") ||
        lower.includes("serverselectiontimeouterror")
      ) {
        return { summary: "The app needs a database the README doesn't say how to set up." };
      }
      return null;
    }
  },
  {
    cause: "needs-secret",
    fixKind: "needs-you",
    match(line) {
      const trimmed = line.trim();
      const keyErrorM = /^KeyError:\s*['"]([A-Z0-9_]+)['"]$/.exec(trimmed);
      if (keyErrorM && keyErrorM[1] === keyErrorM[1].toUpperCase() && keyErrorM[1].length > 1) {
        return { summary: "The app needs a key or a setting the README doesn't explain." };
      }
      const lower = trimmed.toLowerCase();
      const capMatch = /\b([A-Z][A-Z0-9_]*(?:_KEY|_TOKEN|_SECRET|PASSWORD))\b/.exec(trimmed);
      if (capMatch) {
        const after = trimmed.slice(trimmed.indexOf(capMatch[1]) + capMatch[1].length).toLowerCase();
        if (/^\s*(?:is\s+)?(?:not\s+set|missing|required|is\s+empty|must\s+be)/.test(after)) {
          return { summary: "The app needs a key or a setting the README doesn't explain." };
        }
      }
      if (lower.includes("api key") || lower.includes("api_key")) {
        const idx = lower.indexOf("api key") !== -1 ? lower.indexOf("api key") : lower.indexOf("api_key");
        const before = lower.slice(0, idx);
        const after = lower.slice(idx);
        const hasBefore = /\b(?:missing|no|set|provide)\b/.test(before);
        const hasAfter = /(?:not\s+set|missing|required|must\s+be|not\s+found|invalid)/i.test(after);
        if (hasBefore || hasAfter) {
          return { summary: "The app needs a key or a setting the README doesn't explain." };
        }
      }
      if (lower.includes("environment variable")) {
        if (/(?:not\s+set|missing|required)/i.test(lower)) {
          return { summary: "The app needs a key or a setting the README doesn't explain." };
        }
      }
      if (lower.includes("validation errors for") && lower.includes("settings")) {
        return { summary: "The app needs a key or a setting the README doesn't explain." };
      }
      return null;
    }
  },
  {
    cause: "tests-fail",
    fixKind: "code",
    match(rawLine) {
      const cleaned = rawLine.replace(/^[=\s]{1,200}/, "").replace(/[=\s]{1,200}$/, "").trim();
      const lower = cleaned.toLowerCase();
      if (
        (/failed/.test(lower) || /errors/.test(lower)) &&
        /\d\s{1,9}(?:failed|errors)/.test(lower)
      ) {
        const summaryClean = cleaned.replace(/\s{1,9}in\s{1,9}\d{1,9}(?:\.\d{1,9})?s(?:\s{0,9}\([^()]{0,40}\))?$/, "");
        return { summary: `Setup works, but the README's own test command fails on a clean machine (${summaryClean}).` };
      }
      if (cleaned.startsWith("Tests:") && cleaned.includes("failed")) {
        const summaryClean = cleaned.replace(/\s{1,9}in\s{1,9}\d{1,9}(?:\.\d{1,9})?s(?:\s{0,9}\([^()]{0,40}\))?$/, "");
        return { summary: `Setup works, but the README's own test command fails on a clean machine (${summaryClean}).` };
      }
      if (cleaned.includes("npm ERR! Test failed") || cleaned.includes("npm error Test failed")) {
        return { summary: `Setup works, but the README's own test command fails on a clean machine (${cleaned}).` };
      }
      return null;
    }
  },
  {
    cause: "port-never-opened",
    fixKind: "needs-you",
    match(line) {
      const lower = line.toLowerCase();
      if (lower.includes("never started listening") || lower.includes("port never opened")) {
        return { summary: "The run command starts, but the app never opens a port." };
      }
      return null;
    }
  }
];

function diagnoseText(text: string, stdoutTail: string, timedOut: boolean): { cause: string; fixKind: string; summary: string; confident: boolean } {
  const lowerText = text.toLowerCase();
  if (hasNetworkWords(text) && lowerText.includes("from versions: none")) {
    return {
      cause: "network",
      fixKind: "infra",
      summary: "The connection dropped during the installs.",
      confident: true
    };
  }

  const lines = text.split("\n");
  for (const rule of rules) {
    for (const line of lines) {
      const res = rule.match(line, text);
      if (res) {
        return {
          cause: rule.cause,
          fixKind: rule.fixKind,
          summary: res.summary,
          confident: true
        };
      }
    }
  }

  if (hasNetworkWords(text)) {
    return {
      cause: "network",
      fixKind: "infra",
      summary: "The connection dropped or timed out.",
      confident: true
    };
  }

  const lastStdout = getLastStdoutLine(stdoutTail).toLowerCase();
  if (
    (lastStdout.includes("preparing metadata") || lastStdout.includes("building wheel for")) &&
    lastStdout.includes("still running...")
  ) {
    return {
      cause: "no-wheel-for-python",
      fixKind: "code",
      summary: "No ready-made build for this Python: pip tried to compile one and ran out of time.",
      confident: true
    };
  }

  if (
    lastStdout.includes("downloading ") ||
    (lastStdout.includes("━") && (lastStdout.includes("kb/s") || lastStdout.includes("mb/s")))
  ) {
    return {
      cause: "network",
      fixKind: "infra",
      summary: "Downloads were too slow: the step ran out of time mid-download.",
      confident: true
    };
  }

  if (timedOut) {
    return {
      cause: "too-slow",
      fixKind: "needs-you",
      summary: "A setup step did not finish in its time limit.",
      confident: true
    };
  }

  return {
    cause: "unknown",
    fixKind: "needs-you",
    summary: "Setup failed for a reason the rules don't know.",
    confident: false
  };
}

function findFingerprintLine(text: string, resolvedErrorLine: string | null): string {
  if (resolvedErrorLine) {
    return resolvedErrorLine.replace(/\s{0,9}\(\d{1,9}\s{1,9}times\)\s{0,9}$/, "").replace(/\d/g, "");
  }
  const oldWords = [
    "failed to build", "requires a different python", "no matching distribution found", "maturin", "pg_config executable not found", "metadata-generation-failed",
    "fatal error:", "command 'gcc' failed", "error: command 'x86_64-linux-gnu-gcc'",
    "keyerror", "api key", "api_key", "not set", "needs-secret", "command not found", ": not found", "modulenotfounderror: no module named", "cannot find module", "port never opened",
    "temporary failure in name resolution", "readtimeouterror", "connection reset", "etimedout", "econnreset", "could not resolve host"
  ];
  const lines = text.split("\n");
  const oldLine = lines.find((l) => {
    const ll = l.toLowerCase();
    return oldWords.some((w) => ll.includes(w));
  });
  if (oldLine) {
    return oldLine.replace(/\s{0,9}\(\d{1,9}\s{1,9}times\)\s{0,9}$/, "").replace(/\d/g, "");
  }
  const ruleLine = lines.find((l) => rules.some((rule) => rule.match(l, text)));
  if (ruleLine) {
    return ruleLine.replace(/\s{0,9}\(\d{1,9}\s{1,9}times\)\s{0,9}$/, "").replace(/\d/g, "");
  }
  return "";
}

export function diagnose({ repo, step, stdoutTail, stderrTail, errors = "", timedOut = false }: DiagnoseParams): Diagnosis {
  const combined = `${stdoutTail}\n${stderrTail}`;
  let result = diagnoseText(combined, stdoutTail, timedOut);

  let errorLines: string[] = [];
  if (errors) {
    errorLines = errors.split("\n").map((l) => l.trim()).filter(Boolean);
  }

  let resolvedErrorLine: string | null = null;
  if (["tests-fail", "port-never-opened", "unknown"].includes(result.cause) && errorLines.length > 0) {
    let resolved = false;
    for (const errLine of errorLines) {
      const cleanErr = errLine.replace(/\s{0,9}\(\d{1,9}\s{1,9}times\)\s{0,9}$/, "");
      const dErr = diagnoseText(cleanErr, "", false);
      if (!["tests-fail", "port-never-opened", "unknown"].includes(dErr.cause)) {
        result = dErr;
        resolvedErrorLine = errLine;
        resolved = true;
        break;
      }
    }

    if (!resolved) {
      const firstErr = errorLines[0];
      const truncatedErr = firstErr.slice(0, 180);
      result.summary = `${result.summary} The most frequent error: ${truncatedErr}`;
    }
  }

  const fpLine = findFingerprintLine(combined, resolvedErrorLine);
  const rawFp = `${repo}|${step}|${result.cause}|${fpLine}`;
  const fingerprint = createHash("sha256").update(rawFp).digest("hex").slice(0, 12);

  return {
    cause: result.cause,
    fixKind: result.fixKind,
    fingerprint,
    confident: result.confident,
    summary: result.summary
  };
}

export function noInstructions(repo: string, hasReadme: boolean): Diagnosis {
  const cause = "no-setup-steps";
  const fixKind = "doc";
  const confident = true;
  const summary = hasReadme
    ? "The README never says how to install or run the project."
    : "The project has no README, so a newcomer has to guess how to run it.";
  const rawFp = `${repo}|0|${cause}|`;
  const fingerprint = createHash("sha256").update(rawFp).digest("hex").slice(0, 12);
  return {
    cause,
    fixKind,
    fingerprint,
    confident,
    summary
  };
}
