import { openNightLog } from './log.js';
import { acquireLock } from './state.js';
import { workDir, newNightId, nightDir } from './paths.js';
import path from 'node:path';

const command = process.argv[2];
const nightId = newNightId();
const dir = nightDir(nightId);
const log = openNightLog(nightId, path.dirname(dir));
const lockPath = path.join(workDir, 'shift.lock');

if (command === 'shift' || command === 'replay') {
  const lock = acquireLock(lockPath);
  log.event('START', null, null, `Shift ${command} started`);
  log.event('END', null, null, `Shift ${command} ended`);
  lock.release();
  process.exit(0);
}
