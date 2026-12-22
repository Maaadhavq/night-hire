import test from "node:test";
import assert from "node:assert/strict";
import { createPodman } from '../src/podman.js';
import { EventEmitter } from 'node:events';

test('podman runInContainer', async () => {
  let allSpawnedArgs: string[][] = [];
  const mockSpawn = (cmd: string, args: string[]) => {
    allSpawnedArgs.push(args);
    const proc = new EventEmitter() as any;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = () => {
      proc.emit('close', 137);
    };
    setTimeout(() => {
      proc.emit('close', 0);
    }, 10);
    return proc;
  };

  const podman = createPodman(mockSpawn as any);
  
  // Test argument structure
  await podman.runInContainer({
    image: 'python:3.12-slim',
    runId: 'test-1',
    repoDir: '/tmp/repo',
    script: 'echo hello',
    timeoutSec: 10, // long timeout so it doesn't time out
  });

  const spawnedArgs = allSpawnedArgs[0];
  assert.ok(spawnedArgs.includes('run'));
  assert.ok(spawnedArgs.includes('--rm'));
  assert.ok(spawnedArgs.includes('--pull=never'));
  assert.ok(spawnedArgs.includes('--label'));
  assert.ok(spawnedArgs.includes('night-hire.run=test-1'));
  assert.ok(spawnedArgs.includes('python:3.12-slim'));
  assert.ok(spawnedArgs.includes('echo hello'));

  // Test timeout
  const timeoutMockSpawn = (cmd: string, args: string[]) => {
    const proc = new EventEmitter() as any;
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = () => {
      proc.emit('close', 137);
    };
    return proc;
  };

  const timeoutPodman = createPodman(timeoutMockSpawn as any);
  const result = await timeoutPodman.runInContainer({
    image: 'python:3.12-slim',
    runId: 'test-2',
    repoDir: '/tmp/repo',
    script: 'sleep 10',
    timeoutSec: 0.05,
  });
  assert.strictEqual(result.timedOut, true);
});
