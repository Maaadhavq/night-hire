import { spawn } from 'node:child_process';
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
        spawnFn('podman', ['kill', '--label', `night-hire.run=${opts.runId}`]);
        child.kill();
      }, opts.timeoutSec * 1000);

      child.stdout.on('data', (data) => {
        stdout += data.toString();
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
      };
    },

    async sweepContainers(runId?: string): Promise<void> {
      const filter = runId ? `label=night-hire.run=${runId}` : 'label=night-hire.run';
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
        return ['python:3.12-slim', 'python:3.13-slim', 'python:3.14-slim'];
      }
      return ['node:22-slim'];
    }
  };
}
