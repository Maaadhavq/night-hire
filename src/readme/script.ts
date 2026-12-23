// Turns setup and run steps into a robust shell script for the Linux container.
import type { Step } from "./types.js";

const BUILTIN = /^(\.|source|cd|export|alias|set|unset)(\s|$)/;
const SERVER_WAIT = 90;
const SCRIPT_WAIT = 300;

function runLines(step: Step): string[] {
  const wait = step.server ? `\${NH_SERVER_WAIT:-${SERVER_WAIT}}` : `\${NH_SCRIPT_WAIT:-${SCRIPT_WAIT}}`;
  return [
    "NH_BEFORE=$(nh_ports); NH_OK=0; NH_RC=0",
    `( ${step.command} ) > /tmp/nh-run.log 2>&1 &`,
    "NH_PID=$!",
    `for nh_i in $(seq 1 "${wait}"); do`,
    "  NH_NEW=$(comm -13 <(echo \"$NH_BEFORE\") <(nh_ports) | head -n 1)",
    "  if [ -n \"$NH_NEW\" ]; then NH_OK=1; echo \"::ready:: the app answered on port $((16#$NH_NEW))\"; break; fi",
    "  if ! kill -0 \"$NH_PID\" 2>/dev/null; then",
    "    wait \"$NH_PID\" || NH_RC=$?",
    "    if [ \"$NH_RC\" -eq 0 ]; then NH_OK=1; echo \"::ready:: finished\"; break; fi",
    `    echo "::step ${step.n}:: exited $NH_RC"; tail -n 60 /tmp/nh-run.log; exit "$NH_RC"`,
    "  fi",
    "  sleep 1",
    "done",
    ...(step.server
      ? [`if [ \"$NH_OK\" -ne 1 ]; then echo \"::step ${step.n}:: the app never started listening (waited ${wait} s)\"; tail -n 60 /tmp/nh-run.log; exit 97; fi`]
      : [`[ "$NH_OK" -eq 1 ] || echo "::ready:: still running after ${wait} s"`]),
    "kill \"$NH_PID\" 2>/dev/null || true; sleep 1; kill -9 \"$NH_PID\" 2>/dev/null || true",
    "tail -n 20 /tmp/nh-run.log || true",
  ];
}

function commandLine(command: string): string {
  const cmd = command.replace(/^sudo\s+(-\S+\s+)*/, "").replace(/(&&\s*)sudo\s+/g, "$1");
  if (BUILTIN.test(cmd)) return cmd;
  return /^[A-Z_][A-Z0-9_]*=/.test(cmd) ? `timeout 900 env ${cmd}` : `timeout 900 ${cmd}`;
}

export function toShellScript(steps: Step[], prereqs: string[] = []): string {
  const lines = ["set -e", ""];
  if (steps.some((s) => s.kind === "run")) {
    lines.push(`nh_ports() { awk '$4 == "0A" { split($2, a, ":"); print a[2] }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u; }`);
  }
  if (steps.some((s) => /\bapt(-get)?\s+install\b/.test(s.command))) {
    lines.push("export DEBIAN_FRONTEND=noninteractive", `echo 'APT::Get::Assume-Yes "true";' > /etc/apt/apt.conf.d/99night-hire`, "timeout 300 apt-get update -qq || true");
  }
  if (prereqs.length) lines.push("echo \"::step 0::\"", ...prereqs.map((p) => `timeout 900 ${p}`));
  for (const step of steps) {
    lines.push(`echo "::step ${step.n}::"`);
    if (step.kind === "run") lines.push(...runLines(step));
    else lines.push(commandLine(step.command));
  }
  return lines.join("\n");
}

export function failedStep(stdout: string): number {
  const matches = stdout.match(/::step (\d+)::/g);
  if (!matches) return 0;
  const last = matches[matches.length - 1];
  return Number.parseInt(last.replace(/\D/g, ""), 10);
}
