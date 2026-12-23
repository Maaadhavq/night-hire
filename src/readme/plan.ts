// Builds an ordered Linux setup plan and diagnostic findings from a README.
import path from "node:path";
import { codeLines, envFileCommand, numberedCommands } from "./blocks.js";
import { coreCommand, readCommand } from "./command.js";
import type { Finding, FindingKind, Lang, Step } from "./types.js";

interface CollectedCommand {
  command: string;
  comment: string;
  translated: boolean;
  block: number;
  headings: string[];
  intro: string;
  alternative: boolean;
}

const SKIP_HEADING_RE = /\b(deploy|deploying|deployment|production|evaluate|evaluation|benchmarks?|release|releasing|publish|publishing|contributing)\b/i;
const SKIP_INTRO_RE = /\b(once|optional|optionally|if you|alternatively|to rebuild|to retrain|to regenerate)\b/i;

const DOCKER_TOOLS = new Set(["docker", "docker-compose", "podman"]);
const OTHER_OS_TOOLS = new Set(["brew", "choco", "winget", "scoop"]);
const NODE_TOOLS = new Set(["npm", "npx", "yarn", "pnpm", "node", "next", "vite"]);
const PYTHON_TOOLS = new Set([
  "pip",
  "pip3",
  "python",
  "uv",
  "poetry",
  "pipenv",
  "uvicorn",
  "gunicorn",
  "flask",
  "streamlit",
  "pytest",
  "ruff",
  "alembic",
  "jupyter",
]);

const SERVER_DIRECT = new Set(["uvicorn", "gunicorn", "hypercorn", "vite"]);
const SERVER_PKG_SCRIPTS = new Set(["dev", "start", "serve", "preview"]);
const SERVER_PY_MODULES = new Set(["uvicorn", "gunicorn", "http.server", "flask", "streamlit"]);
const NON_RUN_PY_MODULES = new Set(["venv", "pip", "ensurepip"]);

// Collects runnable commands from code blocks, falling back to numbered prose commands.
function collectCommands(readme: string): CollectedCommand[] {
  const collected: CollectedCommand[] = [];
  for (const line of codeLines(readme)) {
    const parsed = readCommand(line.text, line.lang);
    if (parsed) {
      collected.push({
        command: parsed.command,
        comment: parsed.comment,
        translated: parsed.translated,
        block: line.block,
        headings: line.headings,
        intro: line.intro,
        alternative: line.alternative,
      });
    }
  }
  if (collected.length > 0) {
    return collected;
  }
  return numberedCommands(readme).map((cmd) => ({
    command: cmd.command,
    comment: cmd.comment,
    translated: cmd.translated,
    block: 1,
    headings: [],
    intro: "",
    alternative: false,
  }));
}

// Drops git clone commands and an immediately following plain cd <folder>.
function dropCloneCommands(commands: CollectedCommand[]): CollectedCommand[] {
  const kept: CollectedCommand[] = [];
  let justDroppedClone = false;

  for (const item of commands) {
    const core = coreCommand(item.command);
    if (/^git\s+clone\b/.test(core)) {
      justDroppedClone = true;
      continue;
    }
    if (justDroppedClone && /^cd\s+[^/\s]+$/.test(core)) {
      justDroppedClone = false;
      continue;
    }
    justDroppedClone = false;
    kept.push(item);
  }
  return kept;
}

// Checks whether a command's section headings mark it as non-setup.
function hasSkippedHeading(headings: string[]): boolean {
  return headings.some((h) => SKIP_HEADING_RE.test(h));
}

// Checks whether a tool belongs to the container's opposite language.
function isOtherLanguageTool(tool: string, lang?: Lang): boolean {
  if (lang === "python") {
    return NODE_TOOLS.has(tool);
  }
  if (lang === "node") {
    return PYTHON_TOOLS.has(tool);
  }
  return false;
}

// Checks whether a command is a curl/wget call to localhost or 127.0.0.1.
function isLocalHealthCheck(core: string): boolean {
  const first = core.split(/\s+/)[0] ?? "";
  if (first !== "curl" && first !== "wget") {
    return false;
  }
  return /(?:localhost|127\.0\.0\.1)/.test(core);
}

// Classifies a core command as test, server, run, or setup.
function classifyCommand(core: string): { kind: "setup" | "run" | "test"; server: boolean } {
  const words = core.split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  const second = words[1] ?? "";
  const third = words[2] ?? "";

  if (isTestCommand(first, second, third)) {
    return { kind: "test", server: false };
  }
  if (isServerCommand(first, second, third, words[3] ?? "")) {
    return { kind: "run", server: true };
  }
  if (isRunCommand(first, second, third)) {
    return { kind: "run", server: false };
  }
  return { kind: "setup", server: false };
}

function isTestCommand(first: string, second: string, third: string): boolean {
  if (first === "pytest" || first === "ruff" || first === "flake8" || first === "mypy" || first === "tox") {
    return true;
  }
  if (first === "python" && second === "-m" && (third === "pytest" || third === "unittest")) {
    return true;
  }
  if (first === "npm" || first === "pnpm" || first === "yarn") {
    return second === "test" || (second === "run" && third === "test");
  }
  return false;
}

function isServerCommand(first: string, second: string, third: string, fourth: string): boolean {
  if (SERVER_DIRECT.has(first)) {
    return true;
  }
  if ((first === "flask" || first === "streamlit") && second === "run") {
    return true;
  }
  if (first === "jupyter" && (second === "notebook" || second === "lab")) {
    return true;
  }
  if (first === "npm" || first === "pnpm" || first === "yarn") {
    return SERVER_PKG_SCRIPTS.has(second) || (second === "run" && SERVER_PKG_SCRIPTS.has(third));
  }
  if (first === "next" && (second === "dev" || second === "start")) {
    return true;
  }
  if (first === "npx") {
    const hasYes = second === "-y" || second === "--yes";
    const target = hasYes ? third : second;
    const sub = hasYes ? fourth : third;
    return target === "serve" || target === "http-server" || target === "vite" || (target === "next" && (sub === "dev" || sub === "start"));
  }
  if (first === "python" && second === "-m" && SERVER_PY_MODULES.has(third)) {
    return true;
  }
  return first === "python" && second === "manage.py" && third === "runserver";
}

function isRunCommand(first: string, second: string, third: string): boolean {
  if (first === "python") {
    if (second === "-m") {
      return Boolean(third) && !NON_RUN_PY_MODULES.has(third);
    }
    if (!second.endsWith(".py")) {
      return false;
    }
    if (second === "setup.py" || second.endsWith("/setup.py")) {
      return false;
    }
    if ((second === "manage.py" || second.endsWith("/manage.py")) && third === "migrate") {
      return false;
    }
    return true;
  }
  return first === "node" && /\.(?:js|mjs|cjs)$/.test(second);
}

// Extracts the server port from command flags, trailing comment, or defaults to 8000.
function extractPort(command: string, comment: string): number {
  const flagMatch = /(?:--port[=\s]+|--server\.port[=\s]+|-p\s+)(\d+)/.exec(command);
  if (flagMatch) {
    return Number.parseInt(flagMatch[1], 10);
  }
  const commentMatch = /(?:localhost|127\.0\.0\.1):(\d+)/.exec(comment);
  if (commentMatch) {
    return Number.parseInt(commentMatch[1], 10);
  }
  return 8000;
}

// Updates the tracked working directory when a cd command runs.
function updateCwd(cwd: string, command: string): string {
  const match = /^cd\s+(\S+)$/.exec(command.trim());
  if (!match) {
    return cwd;
  }
  return path.posix.resolve(cwd, match[1]);
}

// Inserts the inferred .env copy step before the first run step, or at the end.
function insertEnvStep(steps: Step[], readme: string): void {
  if (steps.length === 0) {
    return;
  }
  const hasEnvCopy = steps.some((s) => /\s\.env(?:\s|&&|;|$)/.test(s.command));
  if (hasEnvCopy) {
    return;
  }
  const envCmd = envFileCommand(readme);
  if (!envCmd) {
    return;
  }
  const envStep: Step = { n: 0, command: envCmd, source: "inferred", kind: "setup" };
  const firstRunIdx = steps.findIndex((s) => s.kind === "run");
  if (firstRunIdx >= 0) {
    steps.splice(firstRunIdx, 0, envStep);
  } else {
    steps.push(envStep);
  }
}

// Checks whether the README asks for an API key, token, or secret.
function needsSecret(readme: string): boolean {
  if (/<your[-_][^>]+>/i.test(readme)) {
    return true;
  }
  if (/\byour[-_](?:api[-_]?key|token|secret)\b/i.test(readme)) {
    return true;
  }
  if (/\b[A-Z0-9_]*(?:API_KEY|_TOKEN|_SECRET|PASSWORD)=/.test(readme)) {
    return true;
  }
  return /\bsk-[A-Za-z0-9]{4,}/.test(readme);
}

type AddFinding = (kind: FindingKind, message: string, severity: Finding["severity"]) => void;

// Checks whether a command cannot run in this container and records any finding.
function isSkippedInContainer(
  core: string,
  sectionKey: string,
  lang: Lang | undefined,
  taintedSections: Set<string>,
  addFinding: AddFinding,
): "skip" | "health" | null {
  const first = core.split(/\s+/)[0] ?? "";
  if (DOCKER_TOOLS.has(first)) {
    addFinding("docker-step-skipped", "Docker steps are not run inside the clean container; the plain setup path is tested instead", "info");
    taintedSections.add(sectionKey);
    return "skip";
  }
  if (first === "ollama") {
    addFinding("local-model-step-skipped", "Steps that need a local AI model (Ollama) are not run in the container", "info");
    taintedSections.add(sectionKey);
    return "skip";
  }
  if (OTHER_OS_TOOLS.has(first)) {
    addFinding("other-system-step-skipped", "Commands for macOS or Windows package managers are not run on Linux", "info");
    return "skip";
  }
  if (isOtherLanguageTool(first, lang)) {
    addFinding("other-language-step-skipped", "The other language's part of the project is not checked in this container", "info");
    return "skip";
  }
  if (isLocalHealthCheck(core)) {
    return "health";
  }
  return null;
}

// Extracts the ordered setup, run, and test steps and diagnostic findings from a README.
export function extractSetupScript(readme: string, lang?: Lang): { steps: Step[]; findings: Finding[] } {
  const commands = dropCloneCommands(collectCommands(readme));
  const steps: Step[] = [];
  const findingsMap = new Map<FindingKind, Finding>();
  const addFinding: AddFinding = (kind, message, severity) => {
    if (!findingsMap.has(kind)) {
      findingsMap.set(kind, { kind, message, severity });
    }
  };

  const taintedSections = new Set<string>();
  const seenInFolder = new Set<string>();
  let cwd = "/";
  let runBlock: number | null = null;
  let seenServerInRunBlock = false;
  let usageExamplesSkipped = 0;
  const anyTranslated = commands.some((item) => item.translated);

  for (const item of commands) {
    if (hasSkippedHeading(item.headings)) {
      continue;
    }

    const core = coreCommand(item.command);
    const sectionKey = item.headings.join("\0");
    const skipStatus = isSkippedInContainer(core, sectionKey, lang, taintedSections, addFinding);
    if (skipStatus === "health") {
      usageExamplesSkipped += 1;
      continue;
    }
    if (skipStatus === "skip") {
      continue;
    }

    if (item.alternative && steps.length > 0) {
      continue;
    }

    const { kind, server } = classifyCommand(core);

    if (kind === "run") {
      if (taintedSections.has(sectionKey) || SKIP_INTRO_RE.test(item.intro)) {
        usageExamplesSkipped += 1;
        continue;
      }
      if (runBlock === null) {
        runBlock = item.block;
      }
      if (item.block !== runBlock || seenServerInRunBlock) {
        usageExamplesSkipped += 1;
        continue;
      }
      if (server) {
        seenServerInRunBlock = true;
      }
    }

    const dedupeKey = `${cwd}\0${item.command}`;
    if (seenInFolder.has(dedupeKey)) {
      continue;
    }
    seenInFolder.add(dedupeKey);
    cwd = updateCwd(cwd, item.command);

    const step: Step = {
      n: 0,
      command: item.command,
      source: item.translated ? "inferred" : "readme",
      kind,
    };
    if (kind === "run") {
      step.background = true;
      step.server = server;
      if (server) {
        step.readyCheck = { port: extractPort(item.command, item.comment) };
      }
    }
    steps.push(step);
  }

  insertEnvStep(steps, readme);
  steps.forEach((s, idx) => {
    s.n = idx + 1;
  });

  if (anyTranslated) {
    addFinding("windows-only", "Windows commands were translated for Linux", "info");
  }
  if (usageExamplesSkipped > 0) {
    addFinding("usage-examples-skipped", `${usageExamplesSkipped} more run commands not executed`, "info");
  }
  if (needsSecret(readme)) {
    addFinding("needs-secret", "Requires secret configuration", "warning");
  }
  if (steps.length === 0) {
    addFinding("no-setup-steps", "No setup steps found in README", "warning");
  }

  return { steps, findings: [...findingsMap.values()] };
}
