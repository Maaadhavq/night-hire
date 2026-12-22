import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { buildMorningReport } from '../src/report.js';
import { openNightLog } from '../src/log.js';

test('buildMorningReport builds markdown and html correctly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-test-'));
  const nightId = 'night-20251222-0700';
  const runsDir = path.join(tmpDir, 'runs');
  const workDir = path.join(tmpDir, 'work');
  
  fs.mkdirSync(runsDir, { recursive: true });
  fs.mkdirSync(path.join(workDir, 'results'), { recursive: true });
  
  // Create log and events
  const log = openNightLog(nightId, runsDir);
  log.event('START', null, null, 'Shift started');
  log.event('ERROR', 'sales-etl-pipeline', '4', 'The process was killed (planned test); picked up at step 4 of 7');
  log.event('RESUME', 'sales-etl-pipeline', '4', 'Resumed at step 4');
  log.event('END', null, null, 'Shift ended');

  // Create results:
  // 1. One pass on all Python versions (e.g. job-finder)
  const res1 = {
    runId: `${nightId}-job-finder-3.12`,
    repo: 'job-finder',
    image: 'docker.io/library/python:3.12-slim',
    status: 'pass',
    durationMs: 120000,
    findings: []
  };
  const res1b = {
    runId: `${nightId}-job-finder-3.13`,
    repo: 'job-finder',
    image: 'docker.io/library/python:3.13-slim',
    status: 'pass',
    durationMs: 140000,
    findings: []
  };
  // 2. One fail with no-wheel-for-python (e.g. beacon)
  const res2 = {
    runId: `${nightId}-beacon-3.14`,
    repo: 'beacon',
    image: '3.14',
    status: 'fail',
    cause: 'no-wheel-for-python',
    summary: 'raised the pydantic pin',
    durationMs: 660000, // 11 min (slowest setup PAD or beacon)
    findings: [],
    pr: { url: 'https://github.com/...', number: 12 },
    fixedBy: 'tirion'
  };
  // 3. One need you (e.g. openpath or employee-management-api)
  const res3 = {
    runId: `${nightId}-employee-management-api-3.14`,
    repo: 'employee-management-api',
    image: '3.14',
    status: 'fail',
    cause: 'needs-secret',
    durationMs: 90000,
    findings: []
  };

  fs.writeFileSync(path.join(workDir, 'results', 'job-finder.json'), JSON.stringify([res1, res1b]));
  fs.writeFileSync(path.join(workDir, 'results', 'beacon.json'), JSON.stringify(res2));
  fs.writeFileSync(path.join(workDir, 'results', 'employee-management-api.json'), JSON.stringify(res3));

  const report = buildMorningReport({ nightId, runsDir, workDir });

  assert.ok(report.markdown.includes('1 yes · 1 fixed tonight · 1 need you'));
  assert.ok(report.markdown.includes('The process was killed'));
  assert.ok(report.markdown.includes('worked'));
  assert.ok(report.markdown.includes('job-finder (Python 3.12, Python 3.13)'), 'versions are short and listed once');
  assert.ok(report.markdown.includes('raised the pydantic pin on 3.14'), 'the fixed line uses the real fix, not a canned one');
  assert.ok(!report.markdown.includes('Raised the pin.'));

  // Check HTML escaping of repo name with special chars
  const resSpecial = {
    runId: `${nightId}-special-3.14`,
    repo: 'repo & <tag>',
    image: '3.14',
    status: 'fail',
    cause: 'needs-secret',
    durationMs: 50000,
    findings: []
  };
  fs.writeFileSync(path.join(workDir, 'results', 'special.json'), JSON.stringify(resSpecial));

  // A result from another night must not count.
  fs.writeFileSync(path.join(workDir, 'results', 'old.json'), JSON.stringify({ runId: 'night-20251221-0700-old-3.14', repo: 'old-repo', image: '3.14', status: 'fail', cause: 'network', findings: [] }));
  const report2 = buildMorningReport({ nightId, runsDir, workDir });
  assert.ok(!report2.markdown.includes('old-repo'));
  assert.ok(report2.html.includes('repo &amp; &lt;tag&gt;'));
  assert.ok(fs.existsSync(path.join(runsDir, nightId, 'morning-report.md')));
  assert.ok(fs.existsSync(path.join(runsDir, nightId, 'morning-report.html')));
});
