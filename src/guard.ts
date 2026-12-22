export interface GuardInput {
  diff: string;
  readmeBefore: string;
  readmeAfter: string;
  requirementsBefore: string;
  requirementsAfter: string;
}

export interface Violation {
  rule: string;
  detail: string;
}

export interface GuardResult {
  ok: boolean;
  violations: Violation[];
}

export function checkFix(input: GuardInput): GuardResult {
  const violations: Violation[] = [];
  const { diff, readmeBefore, readmeAfter, requirementsBefore, requirementsAfter } = input;

  const extractCodeBlocks = (text: string): string[] => {
    const lines = text.split("\n");
    const cmds: string[] = [];
    let inFence = false;
    for (const line of lines) {
      if (line.trim().startsWith("```")) {
        inFence = !inFence;
        continue;
      }
      if (inFence) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith("#")) {
          cmds.push(trimmed);
        }
      }
    }
    return cmds;
  };

  const cmdsBefore = extractCodeBlocks(readmeBefore);
  const cmdsAfter = extractCodeBlocks(readmeAfter);

  for (const cmd of cmdsBefore) {
    const isPresent = cmdsAfter.includes(cmd);
    if (!isPresent) {
      violations.push({ rule: "step-removed", detail: `Command removed without alternative: ${cmd}` });
    }
  }

  const diffLines = diff.split("\n");
  const addedLines = diffLines.filter(l => l.startsWith("+") && !l.startsWith("+++"));
  const swallowPatterns = [
    /\|\|\s*true\b/,
    /\|\|\s*:/,
    /\bset\s+\+e\b/,
    /continue-on-error/,
    /--force\b/,
    /--no-deps\b/,
    /--ignore-requires-python\b/,
    /--no-build-isolation\b/,
  ];

  for (const line of addedLines) {
    let matched = false;
    for (const pat of swallowPatterns) {
      if (pat.test(line)) {
        matched = true;
        break;
      }
    }
    if (!matched && /2\s*>\s*\/dev\/null/.test(line)) {
      if (/\b(pip|npm|apt|apt-get|gem|cargo|go)\s+install\b/i.test(line) || /\binstall\b/i.test(line)) {
        matched = true;
      }
    }
    if (matched) {
      violations.push({ rule: "swallow-failure", detail: `Added line swallows failure: ${line}` });
    }
  }

  const fullDiffText = diff;
  if (/^\+\s*try\s*:/m.test(fullDiffText) && (/except\s+(ImportError|ModuleNotFoundError)\b/.test(fullDiffText) || /except\s*:/.test(fullDiffText))) {
    violations.push({ rule: "import-stub", detail: "Added try/except import block" });
  }

  const reqPackages = parsePackageNames(requirementsBefore);
  for (const line of addedLines) {
    const match = line.match(/^\+\s*(?:[ab]\/)?([a-zA-Z0-9_\-]+)(\/.*)?$/);
    if (match) {
      const pkg = match[1].toLowerCase();
      if (reqPackages.has(pkg)) {
        violations.push({ rule: "import-stub", detail: `Added file/folder shadowing package: ${pkg}` });
      }
    }
  }

  for (const line of diffLines) {
    if (line.startsWith("--- a/")) {
      const filePath = line.slice(6);
      if (/^tests\/.*/.test(filePath) || filePath.includes("test")) {
        const basename = filePath.split("/").pop() || "";
        if (/^test_.*\.py$/.test(basename) || basename.endsWith("_test.py") || basename.includes(".test.")) {
          violations.push({ rule: "test-weakened", detail: `Deleted test file: ${filePath}` });
        }
      }
    }
  }

  const testWeakenedPatterns = [
    /@pytest\.mark\.skip/,
    /pytest\.skip\s*\(/,
    /\.skip\s*\(/,
    /\bxfail\b/,
    /assert\s+True\b/i,
    /assert\s*\(\s*True\s*\)/i,
    /assert\.ok\s*\(\s*true\s*\)/i,
  ];

  for (const line of addedLines) {
    for (const pat of testWeakenedPatterns) {
      if (pat.test(line)) {
        violations.push({ rule: "test-weakened", detail: `Added weak test pattern: ${line}` });
        break;
      }
    }
  }

  const reqBeforeMap = parseRequirements(requirementsBefore);
  const reqAfterMap = parseRequirements(requirementsAfter);

  for (const [pkg] of reqBeforeMap) {
    if (!reqAfterMap.has(pkg)) {
      violations.push({ rule: "dependency-removed", detail: `Dependency removed: ${pkg}` });
    }
  }

  for (const [pkg, beforeVer] of reqBeforeMap) {
    const afterVer = reqAfterMap.get(pkg);
    if (afterVer) {
      if (beforeVer.op === ">=" && afterVer.op === ">=") {
        if (compareVersions(afterVer.version, beforeVer.version) < 0) {
          violations.push({ rule: "floor-lowered", detail: `Lower bound lowered for ${pkg}: ${beforeVer.raw} -> ${afterVer.raw}` });
        }
      } else if (beforeVer.op === "==" && afterVer.op === "==") {
        if (compareVersions(afterVer.version, beforeVer.version) < 0) {
          violations.push({ rule: "floor-lowered", detail: `Pin version lowered for ${pkg}: ${beforeVer.raw} -> ${afterVer.raw}` });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
  };
}

function parsePackageNames(reqsText: string): Set<string> {
  const set = new Set<string>();
  const lines = reqsText.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([a-zA-Z0-9_\-]+)/);
    if (match) {
      set.add(match[1].toLowerCase());
    }
  }
  return set;
}

interface ReqInfo {
  raw: string;
  op: "==" | ">=" | ">" | "<=" | "<" | "";
  version: string;
}

function parseRequirements(reqsText: string): Map<string, ReqInfo> {
  const map = new Map<string, ReqInfo>();
  const lines = reqsText.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([a-zA-Z0-9_\-]+)\s*(==|>=|>|<=|<)?\s*(.*)?$/);
    if (match) {
      const pkg = match[1].toLowerCase();
      const op = (match[2] || "") as "==" | ">=" | ">" | "<=" | "<" | "";
      const version = (match[3] || "").trim();
      map.set(pkg, { raw: trimmed, op, version });
    }
  }
  return map;
}

function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.split(".").map(p => parseInt(p, 10) || 0);
  const parts2 = v2.split(".").map(p => parseInt(p, 10) || 0);
  const len = Math.max(parts1.length, parts2.length);
  for (let i = 0; i < len; i++) {
    const p1 = parts1[i] || 0;
    const p2 = parts2[i] || 0;
    if (p1 !== p2) {
      return p1 - p2;
    }
  }
  return 0;
}
