// Runs a new hire's setup script in a brand-new container, with a real, empty PostgreSQL next to it when the README asks
// for one. Containers carry a label for the work folder that started them, so a start-up sweep only removes its own
// leftovers, never those of another run (a test, a dry run) on the same machine.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { workDir } from './paths.js';

export const WORK_LABEL = `night-hire.work=${crypto.createHash('sha1').update(workDir).digest('hex').slice(0, 10)}`;
export const POSTGRES_IMAGE = 'docker.io/library/postgres:16-alpine';

function cacheDir(kind: string): string {
  const dir = path.join(workDir, 'cache', kind);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export interface RunOpts {
  image: string;
  runId: string;
  repoDir: string;
  script: string;
  timeoutSec: number;
  env?: Record<string, string>;
  /** "user/database" of the local PostgreSQL the README asks for; empty when it asks for none. */
  database?: string;
}

export interface RunResult {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
  /** Last `::step <n>::` marker seen anywhere in the output (0 if none). Long pip output pushes markers out of the tail. */
  lastStep: number;
  /** What the script said once the app was up ("the app answered on port 8000"), or "" if it never got there. */
  ready?: string;
  /** The errors in the whole output, most frequent first: a long test run pushes the real one out of the tails. */
  errors?: string;
  /** Whether the PostgreSQL the README asks for was up; unset when it asks for none. */
  database?: 'ready' | 'failed';
}

export interface Podman {
  runInContainer(opts: RunOpts): Promise<RunResult>;
  sweepContainers(runId?: string): Promise<void>;
  pickImages(lang: 'python' | 'node'): string[];
}

/** Collects error lines ("OSError: libgomp.so.1: ...") from output that arrives in pieces, and counts repeats. */
export function errorCollector() {
  const seen = new Map<string, number>();
  let rest = '';
  const take = (raw: string) => {
    const line = raw.replace(/^E\s+/, '').trim().slice(0, 240);
    if (!/^[\w.]*(?:Error|Exception)\b:|cannot open shared object file|command not found|No module named|^error: /.test(line)) return;
    if (seen.has(line) || seen.size < 200) seen.set(line, (seen.get(line) ?? 0) + 1);
  };
  return {
    add(text: string) {
      const lines = (rest + text).split('\n');
      rest = (lines.pop() ?? '').slice(-2000);
      lines.forEach(take);
    },
    top(n = 6): string {
      take(rest);
      rest = '';
      return [...seen].sort((a, b) => b[1] - a[1]).slice(0, n).map(([line, times]) => (times > 1 ? `${line} (${times} times)` : line)).join('\n');
    },
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createPodman(spawnFn = spawn): Podman {
  /** Runs a short podman command and returns its exit code and output. */
  const podman = (args: string[]) =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      const p = spawnFn('podman', args);
      let out = '';
      p.stdout?.on('data', (d) => (out += d));
      p.on('close', (code) => resolve({ code, out: out.trim() }));
      p.on('error', () => resolve({ code: null, out: '' }));
    });

  const remove = async (filter: string) => {
    const ids = (await podman(['ps', '-aq', '--filter', filter])).out.split('\n').filter(Boolean);
    if (ids.length > 0) await podman(['rm', '-f', ...ids]);
  };

  /**
   * Starts an empty PostgreSQL for one run and waits until it accepts connections. It holds no data and is only
   * reachable from this run's container, so any password works ("trust"). Returns its container id, or null.
   */
  const startPostgres = async (runId: string, database: string): Promise<string | null> => {
    const [user, name] = database.split('/');
    const started = await podman([
      'run', '-d', '--rm', '--pull=never',
      '--label', `night-hire.run=${runId}`, '--label', WORK_LABEL,
      '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', `POSTGRES_USER=${user}`, '-e', `POSTGRES_DB=${name}`,
      POSTGRES_IMAGE,
    ]);
    const id = started.out.split('\n').pop() ?? '';
    if (started.code !== 0 || !id) return null;
    for (let i = 0; i < 60; i++) {
      // Over TCP: while it sets itself up, PostgreSQL answers on its local socket only.
      if ((await podman(['exec', id, 'pg_isready', '-q', '-h', '127.0.0.1', '-U', user, '-d', name])).code === 0) return id;
      await pause(1000);
    }
    await podman(['rm', '-f', id]);
    return null;
  };

  return {
    async runInContainer(opts: RunOpts): Promise<RunResult> {
      const dbId = opts.database ? await startPostgres(opts.runId, opts.database) : null;
      const startTime = Date.now();
      const args = [
        'run', '--rm', '--pull=never',
        '--label', `night-hire.run=${opts.runId}`,
        '--label', WORK_LABEL,
        // The fresh clone is the only thing the new hire gets: mounted at /work, which is also the working directory.
        '-v', `${opts.repoDir}:/work`, '-w', '/work',
        // Package downloads are cached between checks (pip, uv and npm caches only), so re-checks don't download the
        // same files again all night. The container and the clone are still brand new every time.
        '-v', `${cacheDir('pip')}:/root/.cache/pip`, '-v', `${cacheDir('uv')}:/root/.cache/uv`, '-v', `${cacheDir('npm')}:/root/.npm`,
        // Build tools may not download a Rust compiler mid-check: a missing ready-made build then fails in seconds
        // with pip's own error, instead of a 15-minute download-and-compile that fails anyway (no C linker here).
        '-e', 'MATURIN_NO_INSTALL_RUST=1',
        // The database answers on localhost:5432, as it would on the newcomer's own machine.
        ...(dbId ? ['--network', `container:${dbId}`] : []),
        opts.image,
        'bash', '-lc', opts.script
      ];

      const child = spawnFn('podman', args, {
        env: { ...process.env, ...opts.env },
      });

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        // `podman kill` has no label option: find this run's containers by label and remove them.
        void remove(`label=night-hire.run=${opts.runId}`);
        child.kill();
      }, opts.timeoutSec * 1000);

      let lastStep = 0;
      let ready = '';
      const errors = errorCollector();
      const more = errorCollector();
      child.stdout.on('data', (data) => {
        const text = data.toString();
        for (const m of text.matchAll(/::step (\d+)::/g)) lastStep = Number(m[1]);
        for (const m of text.matchAll(/::ready:: ([^\n]+)/g)) ready = m[1].trim();
        errors.add(text);
        stdout += text;
        if (stdout.length > 4000) stdout = stdout.slice(-4000);
      });

      child.stderr.on('data', (data) => {
        more.add(data.toString());
        stderr += data.toString();
        if (stderr.length > 4000) stderr = stderr.slice(-4000);
      });

      const exitCode = await new Promise<number | null>((resolve) => {
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
        child.on('error', () => {
          clearTimeout(timer);
          resolve(null);
        });
      });
      const durationMs = Date.now() - startTime;
      if (dbId) await podman(['rm', '-f', dbId]);

      return {
        exitCode: timedOut ? null : exitCode,
        timedOut,
        durationMs,
        stdoutTail: stdout,
        stderrTail: stderr,
        lastStep,
        ready,
        errors: [errors.top(), more.top()].filter(Boolean).join('\n'),
        ...(opts.database ? { database: dbId ? 'ready' as const : 'failed' as const } : {}),
      };
    },

    async sweepContainers(runId?: string): Promise<void> {
      await remove(runId ? `label=night-hire.run=${runId}` : `label=${WORK_LABEL}`);
    },

    pickImages(lang: 'python' | 'node'): string[] {
      if (lang === 'python') {
        return ['docker.io/library/python:3.12-slim', 'docker.io/library/python:3.13-slim', 'docker.io/library/python:3.14-slim'];
      }
      return ['docker.io/library/node:22-slim'];
    }
  };
}

/**
 * Did the new hire get through? An interactive app that printed its prompt and then met the end of input counts: it
 * started fine, the new hire simply has no keyboard (Python's input() raises EOFError when stdin is closed).
 */
export function outcome(run: RunResult): { ok: boolean; interactive: boolean } {
  const clean = run.exitCode === 0 && !run.timedOut;
  const interactive = !clean && !run.timedOut && /EOFError: EOF when reading a line/.test(`${run.stdoutTail}\n${run.stderrTail}`);
  return { ok: clean || interactive, interactive };
}

// Plain functions over a default instance, for callers that don't need to inject a fake spawn.
const defaultPodman = createPodman();
export const runInContainer = (opts: RunOpts) => defaultPodman.runInContainer(opts);
export const sweepContainers = (runId?: string) => defaultPodman.sweepContainers(runId);
export const pickImages = (lang: 'python' | 'node') => defaultPodman.pickImages(lang);
