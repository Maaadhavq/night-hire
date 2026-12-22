import fs from 'node:fs';
import path from 'node:path';

export function saveJson(filePath: string, value: any) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2));
  fs.renameSync(tmpPath, filePath);
}

export function loadJson(filePath: string, fallback: any) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function acquireLock(lockPath: string) {
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const isAlive = (() => {
      try { process.kill(lock.pid, 0); return true; } catch { return false; }
    })();
    const isRecent = (Date.now() - new Date(lock.heartbeatAt).getTime()) < 120000;
    
    if (isAlive && isRecent) throw new Error("another shift is running");
  }

  const updateHeartbeat = () => {
    saveJson(lockPath, { pid: process.pid, startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() });
  };
  
  updateHeartbeat();
  
  return {
    heartbeat: updateHeartbeat,
    release: () => { if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath); }
  };
}
