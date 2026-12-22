import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const repoRoot = process.env.NIGHT_HIRE_REPO_ROOT || process.cwd();
export const runsDir = process.env.NIGHT_HIRE_RUNS_DIR || path.join(repoRoot, 'runs');
export const workDir = process.env.NIGHT_HIRE_WORK_DIR || path.join(os.homedir(), '.night-hire');

if (!fs.existsSync(workDir)) {
  fs.mkdirSync(workDir, { recursive: true });
}

export function nightDir(nightId: string): string {
  const dir = path.join(runsDir, nightId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function newNightId(now: Date = new Date()): string {
  // IST is UTC+5:30
  const istOffset = 5.5 * 60 * 60 * 1000;
  const istDate = new Date(now.getTime() + istOffset);
  
  const yyyy = istDate.getUTCFullYear();
  const mm = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(istDate.getUTCDate()).padStart(2, '0');
  const hh = String(istDate.getUTCHours()).padStart(2, '0');
  const min = String(istDate.getUTCMinutes()).padStart(2, '0');
  
  return `night-${yyyy}${mm}${dd}-${hh}${min}`;
}
