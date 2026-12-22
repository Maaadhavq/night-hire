import crypto from 'crypto';

export function diagnose({ repo, step, stdoutTail, stderrTail, findings }: { repo: string, step: string, stdoutTail: string, stderrTail: string, findings: string[] }): { cause: string, fixKind: string, fingerprint: string, confident: boolean, summary: string } {
  const combined = [stdoutTail, stderrTail, ...findings].join("\n");
  
  let cause = "unknown";
  let fixKind = "needs-you";
  let confident = false;
  let summary = "Unknown error occurred.";

  const rules = [
    {
      match: /Failed to build|requires a different Python|No matching distribution found|maturin|pg_config executable not found|metadata-generation-failed/i,
      cause: "no-wheel-for-python",
      fixKind: "code",
      summary: "Failed to build installable wheels for some projects."
    },
    {
      match: /fatal error: .*?\.h: No such file|command 'gcc' failed|error: command 'x86_64-linux-gnu-gcc'/i,
      cause: "missing-system-library",
      fixKind: "doc",
      summary: "Missing system library dependency."
    },
    {
      match: /KeyError|API key|api_key|not set|needs-secret/i,
      cause: "needs-secret",
      fixKind: "needs-you",
      summary: "Missing API key or secret."
    },
    {
      match: /command not found|: not found/i,
      cause: "command-not-found",
      fixKind: "doc",
      summary: "Required command not found."
    },
    {
      match: /ModuleNotFoundError: No module named|Cannot find module/i,
      cause: "module-not-found",
      fixKind: "code",
      summary: "Module not found."
    },
    {
      match: /port never opened/i,
      cause: "port-never-opened",
      fixKind: "needs-you",
      summary: "Port never opened."
    },
    {
      match: /Temporary failure in name resolution|ReadTimeoutError|Connection reset|ETIMEDOUT|ECONNRESET|Could not resolve host/i,
      cause: "network",
      fixKind: "infra",
      summary: "Network error."
    }
  ];

  for (const rule of rules) {
    if (rule.match.test(combined)) {
      cause = rule.cause;
      fixKind = rule.fixKind;
      confident = true;
      summary = rule.summary;
      break;
    }
  }

  // A source build still running when the step's time ran out (the last line pip printed): there was no ready-made
  // build for this Python, so pip tried to compile one (recent build tools even download a Rust toolchain for it).
  const lastLine = stdoutTail.trimEnd().split("\n").pop() ?? "";
  if (cause === "unknown" && /(Preparing metadata|Building wheel for)\b.*still running\.\.\.$/.test(lastLine)) {
    cause = "no-wheel-for-python";
    fixKind = "code";
    confident = true;
    summary = "No ready-made build for this Python: pip tried to compile one and ran out of time.";
  }

  // Cut off mid-download (the last thing pip printed is a download or its progress bar): the connection was too slow,
  // not the repo's fault. The night tries it again soon, and the download cache keeps what already arrived.
  if (cause === "unknown" && /(^\s*Downloading \S+|━+.*\b(kB|MB)\/s)/.test(lastLine)) {
    cause = "network";
    fixKind = "infra";
    confident = true;
    summary = "Downloads were too slow: the step ran out of time mid-download.";
  }

  if (cause === "unknown") {
    if (findings.includes("no-setup-steps")) {
      cause = "no-setup-steps";
      fixKind = "doc";
      confident = true;
      summary = "No setup steps found.";
    } else if (findings.includes("windows-only")) {
      cause = "windows-only";
      fixKind = "doc";
      confident = true;
      summary = "Windows-only project.";
    }
  }

  const firstErrorLine = combined.split('\n').find(line => ruleMatches(line, rules)) || "";
  const cleanErrorLine = firstErrorLine.replace(/\d+/g, '');
  const hash = crypto.createHash('sha256').update(`${repo}|${step}|${cause}|${cleanErrorLine}`).digest('hex');
  const fingerprint = hash.substring(0, 12);

  return { cause, fixKind, fingerprint, confident, summary };
}

function ruleMatches(line: string, rules: any[]) {
  return rules.some(rule => rule.match.test(line));
}
