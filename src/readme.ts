// Reads a README the way a newcomer on a clean Linux machine would: which commands to type, in which order, and which
// ones to leave alone (deployment, evaluation, Docker, a second usage example). Plain rules, no model.
export interface Step {
  n: number;
  command: string;
  source: 'readme' | 'inferred';
  line?: number;
  background?: boolean;
  kind?: 'setup' | 'run' | 'test';
  /** The port the README or the command names. The ready check accepts any port the app opens. */
  readyCheck?: { port: number };
  /** True when the command has to keep running and open a port (uvicorn, npm run dev). A script may simply finish. */
  server?: boolean;
}

export interface Finding {
  kind:
    | 'windows-only'
    | 'needs-secret'
    | 'no-setup-steps'
    | 'usage-examples-skipped'
    | 'docker-step-skipped'
    | 'local-model-step-skipped'
    | 'other-system-step-skipped'
    | 'other-language-step-skipped';
  message: string;
  severity: 'info' | 'warning' | 'error';
}

type Lang = 'python' | 'node';

interface RawStep {
  command: string;
  source: 'readme' | 'inferred';
  comment: string;
  fence: number;
  /** The headings above it, outermost first. */
  headings: string[];
  /** The last line of text before the code block. */
  intro: string;
}

const COMMAND_FENCES = new Set(['', 'bash', 'sh', 'shell', 'console', 'zsh', 'powershell', 'pwsh', 'ps1', 'cmd', 'bat']);
const WINDOWS_FENCES = new Set(['powershell', 'pwsh', 'ps1', 'cmd', 'bat']);
const KNOWN_COMMANDS = new Set([
  'pip', 'pip3', 'python', 'python3', 'py', 'uv', 'poetry', 'pipenv', 'conda', 'npm', 'npx', 'yarn', 'pnpm', 'node', 'git', 'cd',
  'source', '.', 'export', 'cp', 'copy', 'mv', 'mkdir', 'make', 'docker', 'docker-compose', 'podman', 'uvicorn', 'gunicorn', 'flask',
  'streamlit', 'pytest', 'jupyter', 'alembic', 'curl', 'wget', 'chmod', 'bash', 'sh', 'sudo', 'apt', 'apt-get', 'brew', 'ruff', 'ollama',
]);

/** Sections a newcomer skips when they only want to run the project. */
const NOT_SETUP = /\b(deploy(ing|ment)?|production|evaluat(e|ion)|benchmarks?|releas(e|ing)|publish(ing)?|contributing)\b/i;
/** "Scoring one record, once a model exists:" or "To retrain it:" introduce something optional. */
const OPTIONAL_INTRO = /\b(once|optional(ly)?|if you|alternatively|to re(build|train|generate))\b/i;

const TEST = /^(pytest|python\s+-m\s+(pytest|unittest)|(npm|pnpm|yarn)\s+(run\s+)?test|ruff|flake8|mypy|tox)\b/;
const SERVER =
  /^(uvicorn|gunicorn|hypercorn|flask\s+run|streamlit\s+run|jupyter\s+(notebook|lab)|(npm|pnpm|yarn)\s+(run\s+)?(dev|start|serve|preview)|(npx\s+)?(vite|next\s+(dev|start))|npx\s+(--?y(es)?\s+)?(serve|http-server)|python\s+-m\s+(uvicorn|gunicorn|http\.server|flask|streamlit)|python\s+manage\.py\s+runserver)\b/;
const SCRIPT = /^(python\s+\S+\.py|python\s+-m\s+\S+|node\s+\S+\.[mc]?js)/;
const NOT_A_SCRIPT = /setup\.py|manage\.py\s+migrate|-m\s+(venv|pip|ensurepip)/;
const PYTHON_TOOLS = /^(pip3?|python|uv|poetry|pipenv|uvicorn|gunicorn|flask|streamlit|pytest|ruff|alembic|jupyter)\b/;
const NODE_TOOLS = /^(npm|npx|yarn|pnpm|node|next|vite)\b/;

/** "PS C:\x> cmd", "C:\x> cmd", "(venv) $ cmd", "me@pc:~$ cmd", "$ cmd" and "> cmd" all become "cmd". */
export function stripPrompt(line: string): { cmd: string; prompted: boolean; windows: boolean } {
  const cmd = line.trim().replace(/^\([\w.-]+\)\s+(?=\S)/, '');
  const windows = /^(?:PS\s?)?[A-Za-z]:\\[^>]*>|^PS\s?>/.exec(cmd);
  if (windows) return { cmd: cmd.slice(windows[0].length).trim(), prompted: true, windows: true };
  const unix = /^(?:[\w.-]+@[\w.-]+(?::[^\s$]*)?\s?)?\$\s+/.exec(cmd);
  if (unix) return { cmd: cmd.slice(unix[0].length).trim(), prompted: true, windows: false };
  return { cmd: cmd.replace(/^>\s+/, ''), prompted: false, windows: false };
}

/** Splits "npm run dev   # http://localhost:3000" into the command and its comment. A # inside quotes stays. */
export function splitComment(line: string): { cmd: string; comment: string } {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return { cmd: line.slice(0, i).trim(), comment: line.slice(i) };
    }
  }
  return { cmd: line.trim(), comment: '' };
}

const slashes = (s: string) => s.replace(/\\/g, '/');

/** The same command on Linux: py, copy, venv\Scripts\activate, .venv\Scripts\python.exe, scripts\x.py, $env:X=... */
export function translateWindows(cmd: string, windowsLine: boolean): string {
  let out = cmd
    .replace(/^py\s+(?:-3(?:\.\d+)?\s+)?/, 'python ')
    .replace(/^copy\s+(?=\S+\s+\S)/i, 'cp ')
    .replace(/^\$env:(\w+)\s*=\s*/i, 'export $1=')
    .replace(/(^|&&\s*|;\s*)(?:source\s+|\.\s+|&\s+|call\s+)?((?:[\w.-]+[\\/])*[\w.-]+)[\\/]Scripts[\\/]activate(?:\.bat|\.ps1)?/gi,
      (_m, lead: string, venv: string) => `${lead}. ${slashes(venv)}/bin/activate`)
    .replace(/((?:[\w.-]+[\\/])*[\w.-]+)[\\/]Scripts[\\/]([\w.-]+?)(?:\.exe)?(?=\s|$)/gi,
      (_m, venv: string, bin: string) => `${slashes(venv)}/bin/${bin}`);
  if (windowsLine || out !== cmd) {
    out = out
      .replace(/^(python|pip|node|npm)\.exe\b/i, '$1')
      .split(' ')
      .map((word) => (/^\.?[\w.-]*(?:\\[\w.-]+)+$/.test(word) ? slashes(word) : word))
      .join(' ');
  }
  return out;
}

/** What a command really starts: the last part of "a && b", without "uv run", a venv path or npm's --prefix. */
export function coreCommand(cmd: string): string {
  const last = cmd.split(/&&|;/).map((p) => p.trim()).filter(Boolean).pop() ?? cmd;
  return last
    .replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, '')
    .replace(/^(?:uv|poetry|pipenv)\s+run\s+/, '')
    .replace(/^(?:\.\/)?(?:[\w.-]+\/)*bin\//, '')
    .replace(/^python3(?:\.\d+)?\b/, 'python')
    .replace(/^(npm|pnpm|yarn)\s+(?:--prefix|-C|--cwd)\s+\S+\s+/, '$1 ');
}

/** ASCII diagrams are not commands: "[Sensor Simulator] --POST-->", a lone "|" or "v", box-drawing lines. */
const isDiagram = (cmd: string) => /^\[[^\]]*\](\s|$)|^[|+\\/v^]\s*$|[─│┌┐└┘├┤┬┴┼═║╔╗╚╝]|-->|<--/.test(cmd);
const isKnownCommand = (cmd: string) => KNOWN_COMMANDS.has(cmd.split(/\s/)[0]) || /^python3\.\d+\s/.test(cmd) || /^(?:\.\/)?(?:[\w.-]+\/)*bin\/[\w.-]+(\s|$)/.test(cmd) || /^\.\/[\w./-]+(\s|$)/.test(cmd);
/** A file tree line, such as "app/" or "config.py   # settings". */
const isFileTree = (cmd: string) => /^[\w.-]+\/|^[\w.-]+\.[a-zA-Z0-9]+/.test(cmd) && !isKnownCommand(cmd);

/** Every code block of the README with its language, its headings and the text that introduces it. */
function* fencedLines(readme: string): Generator<{ text: string; lang: string; fence: number; headings: string[]; intro: string }> {
  const headings: { level: number; text: string }[] = [];
  let inFence = false;
  let lang = '';
  let fence = 0;
  let intro = '';
  let pending = '';
  for (const line of readme.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      if (inFence) {
        fence++;
        lang = trimmed.slice(3).trim().toLowerCase().split(/\s+/)[0] || '';
      } else {
        intro = '';
      }
      pending = '';
      continue;
    }
    if (inFence) {
      // A long command split over lines ("\" in a Unix shell, "`" in PowerShell) is one command.
      const more = WINDOWS_FENCES.has(lang) ? /\s`$/ : /\s\\$/;
      if (more.test(trimmed)) {
        pending += `${trimmed.slice(0, -1).trim()} `;
        continue;
      }
      yield { text: pending + trimmed, lang, fence, headings: headings.map((h) => h.text), intro };
      pending = '';
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (heading) {
      while (headings.length && headings[headings.length - 1].level >= heading[1].length) headings.pop();
      headings.push({ level: heading[1].length, text: heading[2] });
      intro = '';
    } else if (trimmed !== '') {
      intro = trimmed;
    }
  }
}

/** The README text outside its code blocks. */
export function prose(readme: string): string {
  let inFence = false;
  const kept: string[] = [];
  for (const line of readme.split('\n')) {
    if (line.trim().startsWith('```')) inFence = !inFence;
    else if (!inFence) kept.push(line);
  }
  return kept.join('\n');
}

/** One README line as a command for a Linux newcomer, or null if it isn't one. */
function readCommand(text: string, lang: string): { command: string; comment: string; translated: boolean } | null {
  if (text === '' || text.startsWith('#')) return null;
  const { cmd: typed, prompted, windows } = stripPrompt(text);
  if (typed === '' || isDiagram(typed)) return null;
  const { cmd, comment } = splitComment(typed);
  if (cmd === '') return null;
  const command = translateWindows(cmd, windows || WINDOWS_FENCES.has(lang));
  const known = isKnownCommand(command);
  // A block with no language tag holds commands only where a line starts with a known command or a prompt.
  const trusted = lang === '' ? known || prompted : COMMAND_FENCES.has(lang) || known;
  if (!trusted || isFileTree(command)) return null;
  return { command, comment, translated: command !== cmd };
}

/** READMEs without code blocks often put the commands in a numbered list: "3. Start the server: `uvicorn app:app`". */
function listCommands(readme: string): RawStep[] {
  const steps: RawStep[] = [];
  for (const line of prose(readme).split('\n')) {
    if (!/^\s*\d+[.)]\s/.test(line)) continue;
    for (const span of line.matchAll(/`([^`]+)`/g)) {
      const read = isKnownCommand(span[1].trim()) && /\s/.test(span[1].trim()) ? readCommand(span[1].trim(), 'bash') : null;
      if (read) steps.push({ command: read.command, comment: read.comment, source: 'readme', fence: 1, headings: [], intro: '' });
    }
  }
  return steps;
}

/** The settings file a README asks for in words ("Rename `.env.example` to `.env`"), as the command a newcomer types. */
function envFileCommand(readme: string): string | null {
  const m = /\b(?:copy|rename|duplicate)\s+(?:the\s+)?`?(\.?env[\w.-]*|\.env)`?\s+(?:file\s+)?(?:to|as|into)\s+`?(\.env)`?(?![\w.-])/i.exec(prose(readme));
  return m && m[1] !== m[2] ? `cp ${m[1]} ${m[2]}` : null;
}

/** Skips "git clone ..." and the plain "cd <folder>" right after it: the new hire is already in the fresh clone. */
function withoutClone(raw: RawStep[]): RawStep[] {
  return raw.filter((s, i) => {
    if (s.command.startsWith('git clone ')) return false;
    return !(raw[i - 1]?.command.startsWith('git clone ') && /^cd\s+[^/]+$/.test(s.command));
  });
}

const MESSAGES: Partial<Record<Finding['kind'], string>> = {
  'windows-only': 'Windows commands were translated for Linux',
  'docker-step-skipped': 'Docker steps are not run inside the clean container; the plain setup path is tested instead',
  'local-model-step-skipped': 'Steps that need a local AI model (Ollama) are not run in the container',
  'other-system-step-skipped': 'Commands for macOS or Windows package managers are not run on Linux',
  'other-language-step-skipped': "The other language's part of the project is not checked in this container",
};

/** Why a newcomer in this container leaves a command out, or null when they would run it. */
function skipReason(core: string, lang?: Lang): Finding['kind'] | null {
  if (/^(docker|docker-compose|podman)(\s|$)/.test(core)) return 'docker-step-skipped';
  if (/^ollama(\s|$)/.test(core)) return 'local-model-step-skipped';
  if (/^(brew|choco|winget|scoop)\s/.test(core)) return 'other-system-step-skipped';
  if (/^(curl|wget)\b.*(localhost|127\.0\.0\.1)/.test(core)) return 'usage-examples-skipped';
  if ((lang === 'python' && NODE_TOOLS.test(core)) || (lang === 'node' && PYTHON_TOOLS.test(core))) return 'other-language-step-skipped';
  return null;
}

function kindOf(core: string): { kind: 'setup' | 'run' | 'test'; server: boolean } {
  if (TEST.test(core)) return { kind: 'test', server: false };
  if (SERVER.test(core)) return { kind: 'run', server: true };
  if (SCRIPT.test(core) && !NOT_A_SCRIPT.test(core)) return { kind: 'run', server: false };
  return { kind: 'setup', server: false };
}

const portIn = (command: string, comment: string): number => {
  const m = /--(?:server\.)?port[\s=]+(\d+)|\s-p\s+(\d+)/.exec(command) ?? /localhost:(\d+)|127\.0\.0\.1:(\d+)/.exec(comment);
  return m ? Number(m[1] ?? m[2]) : 8000;
};

/**
 * The README's setup commands, in order. `lang` is the container's language: commands of the other language are left out.
 * Of the commands that run the project, only those of the first code block that has any are kept, up to its first
 * server: later ones are usage examples.
 */
export function extractSetupScript(readmeText: string, lang?: Lang): { steps: Step[]; findings: Finding[] } {
  const found = new Map<Finding['kind'], Finding>();
  const note = (kind: Finding['kind'], message = MESSAGES[kind] ?? kind, severity: Finding['severity'] = 'info') => {
    if (!found.has(kind)) found.set(kind, { kind, message, severity });
  };

  let raw: RawStep[] = [];
  for (const l of fencedLines(readmeText)) {
    const read = readCommand(l.text, l.lang);
    if (!read) continue;
    if (read.translated) note('windows-only');
    raw.push({ command: read.command, comment: read.comment, source: read.translated ? 'inferred' : 'readme', fence: l.fence, headings: l.headings, intro: l.intro });
  }
  raw = withoutClone(raw);
  if (raw.length === 0) raw = listCommands(readmeText);

  const steps: Step[] = [];
  const typed = new Set<string>();
  let folder = 0;
  let examples = 0;
  let runFence = 0; // the first code block with a run command
  let serverUp = false;
  let blocked = ''; // a section whose earlier step could not run here (it needs Docker or a local model)
  for (const s of raw) {
    if (s.headings.some((h) => NOT_SETUP.test(h))) continue;
    const core = coreCommand(s.command);
    const section = s.headings.join(' > ');
    const skip = skipReason(core, lang);
    if (skip) {
      if (skip === 'usage-examples-skipped') examples++;
      else note(skip);
      if (skip === 'docker-step-skipped' || skip === 'local-model-step-skipped') blocked = section;
      continue;
    }
    const { kind, server } = kindOf(core);
    if (kind === 'run') {
      const example = (runFence !== 0 && s.fence !== runFence) || serverUp || OPTIONAL_INTRO.test(s.intro) || (blocked !== '' && blocked === section);
      if (example) {
        examples++;
        continue;
      }
      runFence = s.fence;
      serverUp = server;
    }
    if (/^cd\s/.test(s.command)) folder++;
    const key = `${folder}|${s.command}`;
    if (typed.has(key)) continue; // the same command again (a Tests section repeating the install) changes nothing
    typed.add(key);
    const step: Step = { n: steps.length + 1, command: s.command, source: s.source, kind };
    if (kind === 'run') {
      step.background = true;
      step.server = server;
      step.readyCheck = { port: portIn(s.command, s.comment) };
    }
    steps.push(step);
  }

  // The settings file, when the README asks for it in words only: after the installs, before the app starts.
  const env = steps.length > 0 && !steps.some((s) => /^cp\s+\S*env\S*\s+(\S*\/)?\.env$/.test(s.command)) ? envFileCommand(readmeText) : null;
  if (env) {
    const at = steps.findIndex((s) => s.kind === 'run');
    steps.splice(at === -1 ? steps.length : at, 0, { n: 0, command: env, source: 'inferred', kind: 'setup' });
    steps.forEach((s, i) => (s.n = i + 1));
  }

  if (examples > 0) note('usage-examples-skipped', `${examples} more run commands not executed`);
  // Only flag a secret when the README asks the reader to supply one (a placeholder or a KEY/TOKEN/SECRET variable),
  // not whenever the word "token" appears.
  if (/<\s*your[-_ ][^>]*>|your[-_ ]?(api[-_ ]?key|token|secret)|\b[A-Z][A-Z0-9_]*(API_KEY|_TOKEN|_SECRET|PASSWORD)\b\s*=|sk-[A-Za-z0-9]{4,}/i.test(readmeText)) {
    note('needs-secret', 'Requires secret configuration', 'warning');
  }
  if (steps.length === 0) note('no-setup-steps', 'No setup steps found in README', 'warning');
  return { steps, findings: [...found.values()] };
}

/**
 * The local PostgreSQL a README asks for, as "user/database", or "" when it asks for none. A newcomer installs
 * PostgreSQL and creates that database; the crew starts a real, empty one next to the new hire. The names come from
 * the local address in `.env.example` or the README ("postgresql://me:...@localhost:5432/shop"), else from the README's
 * own words ("Create a database named `shop`"). Passwords are never read.
 */
export function postgresFor(readme: string, envExample = ''): string {
  if (!/postgres/i.test(readme)) return '';
  const url = /postgres(?:ql)?(?:\+\w+)?:\/\/([\w-]+)(?::[^@\s/]*)?@(?:localhost|127\.0\.0\.1)(?::5432)?\/([\w-]+)/;
  const m = url.exec(envExample) ?? url.exec(readme);
  if (m) return `${m[1]}/${m[2]}`;
  const named = /\bcreate\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|local\s+|empty\s+)*(?:postgres(?:ql)?\s+)?database\s+(?:named|called)\s+[`"']?([\w-]+)/i.exec(prose(readme)) ?? /\bcreatedb\s+([\w-]+)/.exec(readme);
  return named ? `postgres/${named[1]}` : '';
}

/** Tools a README may ask for that a plain Python or Node image doesn't have, and how a newcomer installs them. */
const TOOL_INSTALL: Record<string, { install: string; lang: Lang; site: RegExp }> = {
  uv: { install: 'pip install -q uv', lang: 'python', site: /docs\.astral\.sh\/uv/ },
  poetry: { install: 'pip install -q poetry', lang: 'python', site: /python-poetry\.org/ },
  pipenv: { install: 'pip install -q pipenv', lang: 'python', site: /pipenv\.pypa\.io/ },
  pnpm: { install: 'npm install -g pnpm', lang: 'node', site: /pnpm\.io/ },
};

/**
 * Tools the steps use and the README's text tells the reader to have ("Requires uv and Node 22"): a newcomer installs
 * them first. A tool the README uses without ever saying so is left missing: that gap is what the check should find.
 */
export function prerequisites(readme: string, steps: Step[], lang?: Lang): string[] {
  const text = prose(readme);
  const wants = (tool: string) =>
    text.split('\n').some((l) => new RegExp(`(^|[^\\w./-])${tool}([^\\w-]|$)`, 'i').test(l) && /\b(requires?|requirements?|needs?|prerequisites?|install|with)\b/i.test(l));
  return Object.entries(TOOL_INSTALL)
    .filter(([tool, t]) => (!lang || t.lang === lang) && steps.some((s) => new RegExp(`(^|&&\\s*|;\\s*)${tool}\\s`).test(s.command)) && (t.site.test(text) || wants(tool)))
    .map(([, t]) => t.install);
}

// Shell builtins change the shell itself, so they cannot run under `timeout` (a separate program).
const BUILTIN = /^(\.|source|cd|export|alias|set|unset)(\s|$)/;
/** Seconds an app gets to open a port, and a script to finish. */
const SERVER_WAIT = 90;
const SCRIPT_WAIT = 300;

/** Starts the app and waits until it opens a port. A script may also just finish, or still be running at the end. */
function runLines(step: Step): string[] {
  // The environment variables are only for tests, which can't wait that long.
  const wait = step.server ? `\${NH_SERVER_WAIT:-${SERVER_WAIT}}` : `\${NH_SCRIPT_WAIT:-${SCRIPT_WAIT}}`;
  return [
    'NH_BEFORE=$(nh_ports); NH_OK=0; NH_RC=0',
    `( ${step.command} ) > /tmp/nh-run.log 2>&1 &`,
    'NH_PID=$!',
    `for nh_i in $(seq 1 "${wait}"); do`,
    '  NH_NEW=$(comm -13 <(echo "$NH_BEFORE") <(nh_ports) | head -n 1)',
    '  if [ -n "$NH_NEW" ]; then NH_OK=1; echo "::ready:: the app answered on port $((16#$NH_NEW))"; break; fi',
    '  if ! kill -0 "$NH_PID" 2>/dev/null; then',
    '    wait "$NH_PID" || NH_RC=$?',
    '    if [ "$NH_RC" -eq 0 ]; then NH_OK=1; echo "::ready:: finished"; break; fi',
    `    echo "::step ${step.n}:: exited $NH_RC"; tail -n 60 /tmp/nh-run.log; exit "$NH_RC"`,
    '  fi',
    '  sleep 1',
    'done',
    ...(step.server
      ? [`if [ "$NH_OK" -ne 1 ]; then echo "::step ${step.n}:: the app never started listening (waited ${wait} s)"; tail -n 60 /tmp/nh-run.log; exit 97; fi`]
      : [`[ "$NH_OK" -eq 1 ] || echo "::ready:: still running after ${wait} s"`]),
    'kill "$NH_PID" 2>/dev/null || true; sleep 1; kill -9 "$NH_PID" 2>/dev/null || true',
    'tail -n 20 /tmp/nh-run.log || true',
  ];
}

/** A setup or test command, with a time limit. The new hire is root in the container, so sudo is dropped. */
function commandLine(command: string): string {
  const cmd = command.replace(/^sudo\s+(-\S+\s+)*/, '').replace(/(&&\s*)sudo\s+/g, '$1');
  if (BUILTIN.test(cmd)) return cmd;
  return /^[A-Z_][A-Z0-9_]*=/.test(cmd) ? `timeout 900 env ${cmd}` : `timeout 900 ${cmd}`;
}

export function toShellScript(steps: Step[], prereqs: string[] = []): string {
  const lines = ['set -e', ''];
  if (steps.some((s) => s.kind === 'run')) {
    // Ports something listens on (state 0A), in hex: a new one means the app is up, whatever port it chose.
    lines.push(`nh_ports() { awk '$4 == "0A" { split($2, a, ":"); print a[2] }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u; }`);
  }
  if (steps.some((s) => /\bapt(-get)?\s+install\b/.test(s.command))) {
    // A slim image has no package lists, and nobody is there to answer "Do you want to continue?".
    lines.push('export DEBIAN_FRONTEND=noninteractive', `echo 'APT::Get::Assume-Yes "true";' > /etc/apt/apt.conf.d/99night-hire`, 'timeout 300 apt-get update -qq || true');
  }
  if (prereqs.length) lines.push('echo "::step 0::"', ...prereqs.map((p) => `timeout 900 ${p}`));
  for (const step of steps) {
    lines.push(`echo "::step ${step.n}::"`);
    if (step.kind === 'run') lines.push(...runLines(step));
    else lines.push(commandLine(step.command));
  }
  return lines.join('\n');
}

export function failedStep(stdout: string): number {
  const matches = stdout.match(/::step (\d+)::/g);
  if (!matches) return 0;
  const last = matches[matches.length - 1];
  return parseInt(last.replace(/\D/g, ''), 10);
}
