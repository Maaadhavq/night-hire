import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openNightLog, verifyChain } from '../src/log.js';

test('log chain verification', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-test-'));
  const nightId = 'test-night';
  
  const log = openNightLog(nightId, tmpDir);
  log.event('STEP', 'repo1', 'step1', 'msg1');
  log.event('STEP', 'repo1', 'step2', 'msg2');
  log.event('STEP', 'repo1', 'step3', 'msg3');
  
  const jsonlPath = path.join(tmpDir, nightId, 'events.jsonl');
  assert.strictEqual(verifyChain(jsonlPath).ok, true);
  
  // Corrupt middle line
  const lines = fs.readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean);
  lines[1] = '{"seq":2,"ts":"...","kind":"STEP","repo":"repo1","step":"step2","msg":"corrupted","prev":"wrong"}';
  fs.writeFileSync(jsonlPath, lines.join('\n') + '\n');
  
  assert.strictEqual(verifyChain(jsonlPath).ok, false);
  assert.strictEqual(verifyChain(jsonlPath).brokenAt, 2);
});

test('reopening the same night after three events continues the chain', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-test-'));
  const nightId = 'test-night';
  
  let log = openNightLog(nightId, tmpDir);
  log.event('STEP', 'repo1', 'step1', 'msg1');
  log.event('STEP', 'repo1', 'step2', 'msg2');
  log.event('STEP', 'repo1', 'step3', 'msg3');
  
  const jsonlPath = path.join(tmpDir, nightId, 'events.jsonl');
  assert.strictEqual(verifyChain(jsonlPath).lines, 3);
  
  log = openNightLog(nightId, tmpDir);
  log.event('STEP', 'repo1', 'step4', 'msg4');
  
  assert.strictEqual(verifyChain(jsonlPath).lines, 4);
  assert.strictEqual(verifyChain(jsonlPath).ok, true);
});

test('a half-written last line is repaired on reopen', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'log-test-'));
  const nightId = 'test-night';
  const jsonlPath = path.join(tmpDir, nightId, 'events.jsonl');
  
  let log = openNightLog(nightId, tmpDir);
  log.event('STEP', 'repo1', 'step1', 'msg1');
  
  // Append half-written line
  fs.appendFileSync(jsonlPath, '{"seq":2,"ts":');
  
  log = openNightLog(nightId, tmpDir);
  log.event('STEP', 'repo1', 'step2', 'msg2');
  
  const lines = fs.readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.some(l => JSON.parse(l).kind === 'REPAIR'));
  assert.strictEqual(verifyChain(jsonlPath).lines, 3); // 1 original + 1 repair + 1 new
  assert.strictEqual(verifyChain(jsonlPath).ok, true);
});
