export interface Step {
  n: number;
  command: string;
  source: 'readme' | 'inferred';
  line?: number;
  background?: boolean;
  readyCheck?: { port: number };
}

export interface Finding {
  kind: 'windows-only' | 'needs-secret' | 'no-setup-steps';
  message: string;
  severity: 'info' | 'warning' | 'error';
}

export function extractSetupScript(readmeText: string): { steps: Step[]; findings: Finding[] } {
  const steps: Step[] = [];
  const findings: Finding[] = [];

  const lines = readmeText.split('\n');
  let inFence = false;
  let fenceLang = '';

  const rawSteps: { command: string; source: 'readme' | 'inferred' }[] = [];
  let windowsFindingAdded = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('```')) {
      if (inFence) {
        inFence = false;
        fenceLang = '';
      } else {
        inFence = true;
        const rest = trimmed.slice(3).trim().toLowerCase();
        fenceLang = rest.split(/\s+/)[0] || '';
      }
      continue;
    }

    if (inFence) {
      const validLangs = ['', 'bash', 'sh', 'shell', 'console', 'zsh', 'powershell', 'ps1', 'cmd', 'bat'];
      if (validLangs.includes(fenceLang)) {
        if (trimmed !== '' && !trimmed.startsWith('#')) {
          let cmd = trimmed;
          if (cmd.startsWith('$ ')) {
            cmd = cmd.slice(2).trim();
          } else if (cmd.startsWith('> ')) {
            cmd = cmd.slice(2).trim();
          }

          if (cmd !== '') {
            let translatedCmd = cmd;
            let source: 'readme' | 'inferred' = 'readme';

            if (/^py\s+-m\s+venv\s+/.test(cmd)) {
              translatedCmd = cmd.replace(/^py\s+/, 'python ');
              source = 'inferred';
              if (!windowsFindingAdded) {
                windowsFindingAdded = true;
                findings.push({
                  kind: 'windows-only',
                  message: 'Windows virtual environment setup command detected',
                  severity: 'info',
                });
              }
            } else if (/^(?:[.\\]+[\w-]+\\)*Scripts\\Activate(?:\.bat|\.ps1)?$/i.test(cmd) || /^[^\s]+\\Scripts\\activate(\.bat)?$/i.test(cmd) || /^[^\s]+\\Scripts\\Activate\.ps1$/i.test(cmd) || /^[.\\]+[^\\]+\\Scripts\\Activate\.ps1$/i.test(cmd) || /[^\s]+\\Scripts\\activate/i.test(cmd)) {
              let venvName = 'venv';
              const match = cmd.match(/([^\s\\]+)\\Scripts\\activate/i) || cmd.match(/\\([^\\]+)\\Scripts\\activate/i) || cmd.match(/^[.\\]*([^\s\\]+)\\Scripts\\activate/i);
              if (match && match[1]) {
                venvName = match[1];
              }
              translatedCmd = `. ${venvName}/bin/activate`;
              source = 'inferred';
              if (!windowsFindingAdded) {
                windowsFindingAdded = true;
                findings.push({
                  kind: 'windows-only',
                  message: 'Windows virtual environment setup command detected',
                  severity: 'info',
                });
              }
            } else if (/^py\s+/.test(cmd)) {
              translatedCmd = cmd.replace(/^py\s+/, 'python ');
              source = 'inferred';
              if (!windowsFindingAdded) {
                windowsFindingAdded = true;
                findings.push({
                  kind: 'windows-only',
                  message: 'Windows virtual environment setup command detected',
                  severity: 'info',
                });
              }
            }

            rawSteps.push({ command: translatedCmd, source });
          }
        }
      }
    }
  }

  // Skip git clone ...; if the next kept command is cd <something> with no slash, skip it too.
  const finalRawSteps: { command: string; source: 'readme' | 'inferred' }[] = [];
  let skippedGitClone = false;
  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i];
    if (step.command.startsWith('git clone ')) {
      skippedGitClone = true;
      continue;
    }
    if (skippedGitClone && /^cd\s+[^\/]+$/.test(step.command)) {
      skippedGitClone = false;
      continue;
    }
    skippedGitClone = false;
    finalRawSteps.push(step);
  }

  for (let i = 0; i < finalRawSteps.length; i++) {
    const raw = finalRawSteps[i];
    const step: Step = {
      n: steps.length + 1,
      command: raw.command,
      source: raw.source,
    };

    if (/^(uvicorn|gunicorn|npm\s+run\s+dev|node\s+server\.js|python\s+-m\s+http\.server)/.test(raw.command)) {
      step.background = true;
      step.readyCheck = { port: 8000 };
    }

    steps.push(step);
  }

  const fullText = readmeText.toLowerCase();
  if (fullText.includes('api_key') || fullText.includes('secret') || fullText.includes('token') || /export\s+\w+=\s*<[^>]+>/.test(readmeText)) {
    findings.push({
      kind: 'needs-secret',
      message: 'Requires secret configuration',
      severity: 'warning',
    });
  }

  if (steps.length === 0) {
    findings.push({
      kind: 'no-setup-steps',
      message: 'No setup steps found in README',
      severity: 'warning',
    });
  }

  return { steps, findings };
}

export function toShellScript(steps: Step[]): string {
  const lines = ['set -e', ''];
  for (const step of steps) {
    lines.push(`echo "::step ${step.n}::"`);
    lines.push(step.command);
  }
  return lines.join('\n');
}

export function failedStep(stdout: string): number {
  const matches = stdout.match(/::step (\d+)::/g);
  if (!matches) return 0;
  const last = matches[matches.length - 1];
  const num = parseInt(last.replace(/[^0-9]/g, ''), 10);
  return num;
}
