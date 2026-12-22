import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { saveJson, loadJson, acquireLock } from '../src/state.js';

test('state round-trip', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
  const file = path.join(tmpDir, 'test.json');
  const data = { a: 1 };
  
  saveJson(file, data);
  assert.deepStrictEqual(loadJson(file, {}), data);
  
  // Test leftover .tmp
  fs.writeFileSync(file + '.tmp', 'garbage');
  assert.deepStrictEqual(loadJson(file, {}), data);
});

test('lock management', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-test-'));
  const lockPath = path.join(tmpDir, 'shift.lock');
  
  const lock1 = acquireLock(lockPath);
  assert.throws(() => acquireLock(lockPath), /another shift is running/);
  lock1.release();
  
  // Dead pid
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, heartbeatAt: new Date().toISOString() }));
  const lock2 = acquireLock(lockPath);
  assert.ok(lock2);
  lock2.release();
});
