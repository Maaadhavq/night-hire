import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function openNightLog(nightId: string, runsDir: string) {
  const dir = path.join(runsDir, nightId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  
  const logPath = path.join(dir, 'night-shift.log');
  const jsonlPath = path.join(dir, 'events.jsonl');

  let seq = 0;
  let lastHash = 'genesis';

  if (fs.existsSync(jsonlPath)) {
    let lines = fs.readFileSync(jsonlPath, 'utf8').split('\n');
    // Remove trailing empty line if it exists
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

    let validLines: string[] = [];
    let repaired = false;

    for (let i = 0; i < lines.length; i++) {
      try {
        JSON.parse(lines[i]);
        validLines.push(lines[i]);
      } catch (e) {
        // If it's the last line, we drop it and repair
        if (i === lines.length - 1) {
          repaired = true;
          break;
        } else {
          // If it's not the last line, we keep it as is (it will fail verifyChain)
          validLines.push(lines[i]);
        }
      }
    }

    if (repaired) {
      fs.writeFileSync(jsonlPath, validLines.join('\n') + '\n');
      // Add REPAIR event
      seq = validLines.length > 0 ? JSON.parse(validLines[validLines.length - 1]).seq : 0;
      lastHash = validLines.length > 0 ? crypto.createHash('sha256').update(validLines[validLines.length - 1]).digest('hex') : 'genesis';
      
      // We need to call event() to write the REPAIR event, but we are inside openNightLog.
      // Let's just manually write it for now or refactor.
      // Actually, the requirement says "write a REPAIR event".
      const repairMsg = `REPAIR: dropped ${lines.length - validLines.length} bytes (or partial line)`;
      // We can't easily call event() here because it's not defined yet.
      // Let's just append it.
      const now = new Date();
      const ts = now.toISOString();
      const eventObj = { seq: seq + 1, ts, kind: 'REPAIR', repo: null, step: null, msg: repairMsg, prev: lastHash };
      const jsonLine = JSON.stringify(eventObj);
      fs.appendFileSync(jsonlPath, jsonLine + '\n');
      seq++;
      lastHash = crypto.createHash('sha256').update(jsonLine).digest('hex');
    } else {
      if (lines.length > 0) {
        const lastLine = lines[lines.length - 1];
        seq = JSON.parse(lastLine).seq;
        lastHash = crypto.createHash('sha256').update(lastLine).digest('hex');
      }
    }
  }

  // Ensure night-shift.log ends with a newline
  if (fs.existsSync(logPath)) {
    const content = fs.readFileSync(logPath, 'utf8');
    if (content.length > 0 && !content.endsWith('\n')) {
      fs.appendFileSync(logPath, '\n');
    }
  }

  return {
    event(kind: string, repo: string | null, step: string | null, msg: string, data?: any) {
      seq++;
      const now = new Date();
      const ts = now.toISOString();
      
      // IST formatting for log
      const istOffset = 5.5 * 60 * 60 * 1000;
      const istDate = new Date(now.getTime() + istOffset);
      const istStr = istDate.toISOString().replace('T', ' ').substring(0, 19) + ' IST';
      
      const logLine = `${istStr}  ${kind.padEnd(8)}  ${(repo || '-').padEnd(24)}  ${(step || '-').padEnd(10)}  ${msg}`;
      fs.appendFileSync(logPath, logLine + '\n');

      const eventObj = { seq, ts, kind, repo, step, msg, data, prev: lastHash };
      const jsonLine = JSON.stringify(eventObj);
      fs.appendFileSync(jsonlPath, jsonLine + '\n');
      
      lastHash = crypto.createHash('sha256').update(jsonLine).digest('hex');
    },
    close() {}
  };
}

export function verifyChain(jsonlPath: string) {
  if (!fs.existsSync(jsonlPath)) return { ok: false, brokenAt: 1 };
  const lines = fs.readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean);
  let expectedPrev = 'genesis';
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let obj;
    try {
      obj = JSON.parse(line);
    } catch (e) {
      return { ok: false, brokenAt: i + 1 };
    }
    if (obj.prev !== expectedPrev) return { ok: false, brokenAt: i + 1 };
    expectedPrev = crypto.createHash('sha256').update(line).digest('hex');
  }
  return { ok: true, lines: lines.length };
}
