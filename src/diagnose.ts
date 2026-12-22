// The Mentor's rule table: what stopped the new hire, read from the error output only. What the README looked like (its
// "findings") never decides: a README with Windows commands can still fail for a completely different reason.
import crypto from 'crypto';
import { failingPackage } from './pypi.js';

export interface Diagnosis {
  cause: string;
  /** Who can fix it: Tirion (doc, code), a person (needs-you), or nobody because it isn't the repo's fault (infra). */
  fixKind: string;
  fingerprint: string;
  confident: boolean;
  summary: string;
}

interface Rule {
  match: RegExp;
  cause: string;
  fixKind: string;
  summary: string | ((m: RegExpExecArray, text: string) => string);
}

const NETWORK = /Temporary failure in name resolution|NameResolutionError|NewConnectionError|ReadTimeoutError|ConnectTimeoutError|IncompleteRead|Connection reset|Connection timed out|Network is unreachable|ETIMEDOUT|ECONNRESET|EAI_AGAIN|Could not resolve host|error sending request for url/i;

const firstGroup = (m: RegExpExecArray) => m.slice(1).find((g) => g !== undefined) ?? '';

function missingCommand(name: string): string {
  return name.includes('/')
    ? `The README runs \`${name}\`, but no earlier step creates it on a clean machine.`
    : `The README uses \`${name}\`, which a clean machine doesn't have, and never says to install it.`;
}

/** First match wins, so the specific causes come before the general ones. */
const RULES: Rule[] = [
  {
    match: /syntax error near unexpected token|syntax error: unexpected|unexpected EOF while looking for/,
    cause: 'unreadable-command',
    fixKind: 'infra',
    summary: "The crew misread one of the README's commands: our reader's mistake, not the repo's.",
  },
  {
    match: /Failed to build|requires a different Python|No matching distribution found|maturin|pg_config executable not found|metadata-generation-failed/i,
    cause: 'no-wheel-for-python',
    fixKind: 'code',
    summary: (_m, text) => {
      const pkg = failingPackage(text);
      return pkg ? `A pinned version of ${pkg} has no ready-made build for this Python.` : 'A pinned package has no ready-made build for this Python.';
    },
  },
  {
    match: /([\w.+-]+\.so(?:\.\d+)*): cannot open shared object file|fatal error: (\S+?\.h): No such file|(command '\S*gcc') failed/i,
    cause: 'missing-system-library',
    fixKind: 'doc',
    summary: (m) => (m[3] ? 'Setup compiles code, and a clean machine has no compiler.' : `Setup needs the system library \`${firstGroup(m)}\`, which a clean machine doesn't have.`),
  },
  {
    match: /failed to run command ['‘]([^'’]+)['’]|(?:^|[\s:])([\w./+-]+): command not found|\bsh: \d+: ([\w./-]+): not found/m,
    cause: 'command-not-found',
    fixKind: 'doc',
    summary: (m) => missingCommand(firstGroup(m)),
  },
  {
    match: /No module named '?([\w.]+)'?|Cannot find module '([^']+)'/,
    cause: 'module-not-found',
    fixKind: 'code',
    summary: (m) => `The code imports \`${firstGroup(m)}\`, which the project's requirements don't install.`,
  },
  {
    match: /connection to server at .* failed|could not connect to server|Can't connect to MySQL|ECONNREFUSED\S*:(?:5432|3306|6379|27017)|psycopg2?\.OperationalError|redis\.exceptions\.ConnectionError|ServerSelectionTimeoutError/,
    cause: 'needs-database',
    fixKind: 'needs-you',
    summary: "The app needs a database the README doesn't say how to set up.",
  },
  {
    match: /KeyError: ['"][A-Z][A-Z0-9_]+['"]|\b[A-Z][A-Z0-9_]*(?:_KEY|_TOKEN|_SECRET|PASSWORD)\b[^\n]{0,80}(?:not set|missing|required|is empty|must be)|[Aa][Pp][Ii][_ ]?[Kk][Ee][Yy][^\n]{0,60}(?:not set|missing|required|must be|not found|invalid)|(?:[Mm]issing|[Nn]o|[Ss]et|[Pp]rovide)\b[^\n]{0,30}\bAPI[_ ]?[Kk]ey|[Ee]nvironment variable[^\n]{0,60}(?:not set|missing|required)|validation errors? for \w*Settings/,
    cause: 'needs-secret',
    fixKind: 'needs-you',
    summary: "The app needs a key or a setting the README doesn't explain.",
  },
  {
    match: /^(?:=+ )?(\d+ (?:failed|errors?)\b[^=\n]*?) in [\d.]+s|^Tests:\s+(\d+ failed[^\n]*)|npm (?:ERR!|error) (Test failed)/m,
    cause: 'tests-fail',
    fixKind: 'code',
    summary: (m) => `Setup works, but the README's own test command fails on a clean machine (${firstGroup(m).trim()}).`,
  },
  {
    match: /never started listening|port never opened/i,
    cause: 'port-never-opened',
    fixKind: 'needs-you',
    summary: 'The run command starts, but the app never opens a port.',
  },
];

/** The words the first version of this table looked for. Fingerprints are built on them, so a known failure keeps its id. */
const FIRST_RULES = [
  /Failed to build|requires a different Python|No matching distribution found|maturin|pg_config executable not found|metadata-generation-failed/i,
  /fatal error: .*?\.h: No such file|command 'gcc' failed|error: command 'x86_64-linux-gnu-gcc'/i,
  /KeyError|API key|api_key|not set|needs-secret/i,
  /command not found|: not found/i,
  /ModuleNotFoundError: No module named|Cannot find module/i,
  /port never opened/i,
  /Temporary failure in name resolution|ReadTimeoutError|Connection reset|ETIMEDOUT|ECONNRESET|Could not resolve host/i,
];

const network = (summary: string) => ({ cause: 'network', fixKind: 'infra', confident: true, summary });

function explain(stdoutTail: string, text: string, timedOut: boolean): Omit<Diagnosis, 'fingerprint'> {
  // When the connection drops, pip ends with "No matching distribution found ... (from versions: none)": the package
  // is fine, the network isn't.
  if (NETWORK.test(text) && /from versions: none/.test(text)) return network('The connection dropped during the installs.');
  for (const rule of RULES) {
    const m = rule.match.exec(text);
    if (m) {
      return { cause: rule.cause, fixKind: rule.fixKind, confident: true, summary: typeof rule.summary === 'string' ? rule.summary : rule.summary(m, text) };
    }
  }
  if (NETWORK.test(text)) return network('The connection dropped or timed out.');

  const lastLine = stdoutTail.trimEnd().split('\n').pop() ?? '';
  // A source build still running when the step's time ran out (the last line pip printed): there was no ready-made
  // build for this Python, so pip tried to compile one (recent build tools even download a Rust toolchain for it).
  if (/(Preparing metadata|Building wheel for)\b.*still running\.\.\.$/.test(lastLine)) {
    return { cause: 'no-wheel-for-python', fixKind: 'code', confident: true, summary: 'No ready-made build for this Python: pip tried to compile one and ran out of time.' };
  }
  // Cut off mid-download (the last thing pip printed is a download or its progress bar): the connection was too slow,
  // not the repo's fault. The night tries it again soon, and the download cache keeps what already arrived.
  if (/(^\s*Downloading \S+|━+.*\b(kB|MB)\/s)/.test(lastLine)) return network('Downloads were too slow: the step ran out of time mid-download.');
  if (timedOut) return { cause: 'too-slow', fixKind: 'needs-you', confident: true, summary: 'A setup step did not finish in its time limit.' };
  return { cause: 'unknown', fixKind: 'needs-you', confident: false, summary: 'Setup failed for a reason the rules don\'t know.' };
}

const TIMES = / \(\d+ times\)$/;
/** Causes that only say where it stopped. The errors from earlier in the output may say why. */
const VAGUE = new Set(['tests-fail', 'port-never-opened', 'unknown']);

export function diagnose({ repo, step, stdoutTail, stderrTail, errors = '', timedOut = false }: {
  repo: string;
  step: string;
  stdoutTail: string;
  stderrTail: string;
  /** Error lines from the whole output, most frequent first. */
  errors?: string;
  timedOut?: boolean;
  /** Kept for callers that still pass them; findings never decide the cause. */
  findings?: string[];
}): Diagnosis {
  const text = `${stdoutTail}\n${stderrTail}`;
  const d = explain(stdoutTail, text, timedOut);
  if (VAGUE.has(d.cause) && errors) {
    // One error at a time, most frequent first: 45 tests that miss one library outweigh one odd message.
    for (const line of errors.split('\n')) {
      const why = explain('', line, false);
      if (!VAGUE.has(why.cause)) return { ...why, fingerprint: fingerprintOf(repo, step, why.cause, line.replace(TIMES, '')) };
    }
    d.summary = `${d.summary.replace(/\.$/, '')}. The most frequent error: ${errors.split('\n')[0].slice(0, 180)}`;
  }
  return { ...d, fingerprint: fingerprintOf(repo, step, d.cause, text) };
}

/** The id of a failure: repo, step, cause and the first line that names the error, without its numbers. */
function fingerprintOf(repo: string, step: string, cause: string, text: string): string {
  const lines = text.split('\n');
  const line = lines.find((l) => FIRST_RULES.some((r) => r.test(l))) ?? lines.find((l) => RULES.some((r) => r.match.test(l))) ?? '';
  return crypto.createHash('sha256').update(`${repo}|${step}|${cause}|${line.replace(/\d+/g, '')}`).digest('hex').slice(0, 12);
}

/** The verdict when every command worked but the README gave none: a stranger is left guessing. */
export function noInstructions(repo: string, hasReadme: boolean): Diagnosis {
  return {
    cause: 'no-setup-steps',
    fixKind: 'doc',
    confident: true,
    summary: hasReadme ? 'The README never says how to install or run the project.' : 'The project has no README, so a newcomer has to guess how to run it.',
    fingerprint: fingerprintOf(repo, '0', 'no-setup-steps', ''),
  };
}
