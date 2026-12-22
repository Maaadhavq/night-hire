import test from "node:test";
import assert from "node:assert/strict";
import { extractSetupScript, toShellScript, failedStep } from '../src/readme.js';

test('extractSetupScript', () => {
  const readme = `
\`\`\`bash
$ git clone https://github.com/user/repo
$ cd repo
$ pip install .
# comment
$ uvicorn main:app
\`\`\`
`;
  const { steps } = extractSetupScript(readme);
  assert.strictEqual(steps.length, 2);
  assert.strictEqual(steps[0].command, 'pip install .');
  assert.strictEqual(steps[1].command, 'uvicorn main:app');
  assert.strictEqual(steps[1].background, true);
  assert.strictEqual(steps[1].readyCheck?.port, 8000);
});

test('windows README', () => {
  const readme = `
\`\`\`powershell
py -m venv venv
venv\\Scripts\\activate
py app.py
\`\`\`
`;
  const { findings, steps } = extractSetupScript(readme);
  assert.ok(findings.some(f => f.kind === 'windows-only'));
  assert.strictEqual(steps[0].command, 'python -m venv venv');
  assert.strictEqual(steps[1].command, '. venv/bin/activate');
  assert.strictEqual(steps[2].command, 'python app.py');
  assert.strictEqual(steps[0].source, 'inferred');
  assert.strictEqual(steps[1].source, 'inferred');
  assert.strictEqual(steps[2].source, 'inferred');
});

test('no setup steps', () => {
  const readme = 'Check out this project! It uses requirements.txt.';
  const { findings } = extractSetupScript(readme);
  assert.ok(findings.some(f => f.kind === 'no-setup-steps'));
});

test('needs secret', () => {
  const readme = 'export API_KEY=<your-api-key>';
  const { findings } = extractSetupScript(readme);
  assert.ok(findings.some(f => f.kind === 'needs-secret'));
});

test('toShellScript', () => {
  const steps = [{ n: 1, command: 'echo hi', source: 'readme' as const, line: 1 }];
  const script = toShellScript(steps);
  assert.ok(script.startsWith('set -e'));
  assert.ok(script.includes('echo "::step 1::"'));
});

test('failedStep', () => {
  const stdout = '::step 1::\nok\n::step 2::\nboom';
  assert.strictEqual(failedStep(stdout), 2);
});
