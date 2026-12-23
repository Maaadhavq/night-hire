// Extracts PostgreSQL and prerequisite tool requirements from a README.
import { prose } from "./blocks.js";
import type { Lang, Step } from "./types.js";

interface ToolSpec {
  name: string;
  install: string;
  site: string;
  lang: Lang;
}

const PREREQ_TOOLS: ToolSpec[] = [
  { name: "uv", install: "pip install -q uv", site: "docs.astral.sh/uv", lang: "python" },
  { name: "poetry", install: "pip install -q poetry", site: "python-poetry.org", lang: "python" },
  { name: "pipenv", install: "pip install -q pipenv", site: "pipenv.pypa.io", lang: "python" },
  { name: "pnpm", install: "npm install -g pnpm", site: "pnpm.io", lang: "node" },
];

const LOCAL_PG_URL_RE = /(?:postgres|postgresql|postgresql\+psycopg):\/\/(?:([^:@/\s]+)(?::[^@/\s]*)?@)?(?:localhost|127\.0\.0\.1)(?::5432)?\/([A-Za-z0-9_.-]+)/i;
const CREATE_DB_PROSE_RE = /create\s+(?:a\s+)?(?:(?:new|local|empty)\s+)*database\s+(?:named|called)\s+`?([A-Za-z0-9_.-]+)`?/i;
const CREATEDB_CMD_RE = /\bcreatedb\s+`?([A-Za-z0-9_.-]+)`?/;
const PROSE_ASK_RE = /\b(?:requires?|requirements|needs?|prerequisites?|install|with)\b/i;

// Finds a local PostgreSQL user/database pair from envExample, URLs, or prose.
export function postgresFor(readme: string, envExample = ""): string {
  if (!/postgres/i.test(readme)) {
    return "";
  }

  const envMatch = LOCAL_PG_URL_RE.exec(envExample);
  if (envMatch) {
    return `${envMatch[1] || "postgres"}/${envMatch[2]}`;
  }

  const readmeMatch = LOCAL_PG_URL_RE.exec(readme);
  if (readmeMatch) {
    return `${readmeMatch[1] || "postgres"}/${readmeMatch[2]}`;
  }

  const proseMatch = CREATE_DB_PROSE_RE.exec(prose(readme));
  if (proseMatch) {
    return `postgres/${proseMatch[1]}`;
  }

  const createdbMatch = CREATEDB_CMD_RE.exec(readme);
  if (createdbMatch) {
    return `postgres/${createdbMatch[1]}`;
  }

  return "";
}

// Checks whether any setup step invokes the given tool as a command.
function stepsUseTool(steps: Step[], tool: string): boolean {
  const re = new RegExp(`(?:^|[;&]\\s*)${tool}(?:\\s|$)`);
  return steps.some((s) => re.test(s.command));
}

// Checks whether the README prose tells the reader to have the given tool.
function proseAsksForTool(proseText: string, tool: ToolSpec): boolean {
  if (proseText.includes(tool.site)) {
    return true;
  }
  const nameRe = new RegExp(`\\b${tool.name}\\b`, "i");
  return proseText.split("\n").some((line) => nameRe.test(line) && PROSE_ASK_RE.test(line));
}

// Returns install commands for tools that the steps use and the prose asks for.
export function prerequisites(readme: string, steps: Step[], lang?: Lang): string[] {
  const proseText = prose(readme);
  const installs: string[] = [];

  for (const tool of PREREQ_TOOLS) {
    if (lang && tool.lang !== lang) {
      continue;
    }
    if (stepsUseTool(steps, tool.name) && proseAsksForTool(proseText, tool)) {
      installs.push(tool.install);
    }
  }

  return installs;
}
