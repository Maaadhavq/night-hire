import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { workDir } from './paths.js';

// Containers carry a label for the work folder that started them, so a start-up sweep only removes its own
// leftovers, never those of another run (a test, a dry run) on the same machine.
function cacheDir(kind: string): string {
  const dir = path.join(workDir, 'cache', kind);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const WORK_LABEL = `night-hire.work=${crypto.createHash('sha1').update(workDir).digest('hex').slice(0, 10)}`;
import fs from 'node:fs';
import path from 'node:path';

export interface RunOpts {
  image: string;
  runId: string;
  repoDir: string;
  script: string;
  timeoutSec: number;
  env?: Record<string, string>;
}

export interface RunResult {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  stdoutTail: string;
  stderrTail: string;
  /** Last `::step <n>::` marker seen anywhere in the output (0 if none). Long pip output pushes markers out of the tail. */
  lastStep: number;
}

export interface Podman {
  runInContainer(opts: RunOpts): Promise<RunResult>;
  sweepContainers(runId?: string): Promise<void>;
  pickImages(lang: 'python' | 'node'): string[];
}

export function createPodman(spawnFn = spawn): Podman {
  return {
    async runInContainer(opts: RunOpts): Promise<RunResult> {
      const startTime = Date.now();
      const args = [
        'run', '--rm', '--pull=never',
        '--label', `night-hire.run=${opts.runId}`,
        '--label', WORK_LABEL,
        // The fresh clone is the only thing the new hire gets: mounted at /work, which is also the working directory.
        '-v', `${opts.repoDir}:/work`, '-w', '/work',
        // Package downloads are cached between checks (pip and npm caches only), so re-checks don't download the
        // same files again all night. The container and the clone are still brand new every time.
        '-v', `${cacheDir('pip')}:/root/.cache/pip`, '-v', `${cacheDir('npm')}:/root/.npm`,
        // Build tools may not download a Rust compiler mid-check: a missing ready-made build then fails in seconds
        // with pip's own error, instead of a 15-minute download-and-compile that fails anyway (no C linker here).
        '-e', 'MATURIN_NO_INSTALL_RUST=1',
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
        const ps = spawnFn('podman', ['ps', '-q', '--filter', `label=night-hire.run=${opts.runId}`]);
        let ids = '';
        ps.stdout?.on('data', (d) => (ids += d));
        ps.on('close', () => {
          const list = ids.trim().split('\n').filter(Boolean);
          if (list.length > 0) spawnFn('podman', ['rm', '-f', ...list]);
        });
        child.kill();
      }, opts.timeoutSec * 1000);

      let lastStep = 0;
      child.stdout.on('data', (data) => {
        const text = data.toString();
        for (const m of text.matchAll(/::step (\d+)::/g)) lastStep = Number(m[1]);
        stdout += text;
        if (stdout.length > 4000) stdout = stdout.slice(-4000);
      });

      child.stderr.on('data', (data) => {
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

      return {
        exitCode: timedOut ? null : exitCode,
        timedOut,
        durationMs: Date.now() - startTime,
        stdoutTail: stdout,
        stderrTail: stderr,
        lastStep,
      };
    },

    async sweepContainers(runId?: string): Promise<void> {
      const filter = runId ? `label=night-hire.run=${runId}` : `label=${WORK_LABEL}`;
      const { stdout } = await new Promise<{ stdout: string }>((resolve) => {
        const p = spawnFn('podman', ['ps', '-aq', '--filter', filter]);
        let out = '';
        p.stdout.on('data', (d) => out += d);
        p.on('close', () => resolve({ stdout: out }));
      });
      const ids = stdout.trim().split('\n').filter(Boolean);
      if (ids.length > 0) {
        await new Promise((resolve) => {
          const p = spawnFn('podman', ['rm', '-f', ...ids]);
          p.on('close', resolve);
        });
      }
    },

    pickImages(lang: 'python' | 'node'): string[] {
      if (lang === 'python') {
        return ['docker.io/library/python:3.12-slim', 'docker.io/library/python:3.13-slim', 'docker.io/library/python:3.14-slim'];
      }
      return ['docker.io/library/node:22-slim'];
    }
  };
}

// Plain functions over a default instance, for callers that don't need to inject a fake spawn.
const defaultPodman = createPodman();
export const runInContainer = (opts: RunOpts) => defaultPodman.runInContainer(opts);
export const sweepContainers = (runId?: string) => defaultPodman.sweepContainers(runId);
export const pickImages = (lang: 'python' | 'node') => defaultPodman.pickImages(lang);
