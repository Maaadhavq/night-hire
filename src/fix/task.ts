// Everything Tirion is told when it fixes a project or reviews a ticket at night.
import type { CheckResult } from "../runner.js";
import type { Issue } from "./types.js";
import { langOf } from "../tools.js";

export const ADVICE: Record<string, string> = {
  "no-wheel-for-python": "a pinned package has no ready-made build (wheel) for this Python version, so pip tries to compile it. Raise that pin, and only the pins that must move with it, to the oldest release that supports this version (requirements*.txt, pyproject.toml, setup.py).",
  "module-not-found": "the code imports a module that no dependency file lists. Add its package there, in that file's own style.",
  "command-not-found": "say in the README, before the step that needs it, how to install or create it on Linux and macOS. A Windows-only command (`py`, `venv\\Scripts\\activate`) stays, with the Linux and macOS form next to it.",
  "missing-system-library": "add the command that installs it (Debian or Ubuntu: `sudo apt-get install -y ...`) to the README, before the step that needs it.",
  "tests-fail": "the project installs, but its own test command fails on a clean machine, usually because a package without an upper limit moved to a new major version. Give it a limit (`name>=2.0,<3`). Do not change code or tests.",
  "no-setup-steps": "find out from the project's files how it is installed and started, then add a short Setup section to README.md (create the file if there is none) with those commands in one fenced bash block, up to the command that starts it. At most one sentence about the project, and nothing that is not in the files.",
  "port-never-opened": "the app never started listening. Make the README's run command work for a fresh clone; document any setting it needs, with a safe local default.",
};

export function shortName(image: string): string {
  return image.split("/").pop() ?? image;
}

export function pythonOf(image: string): string | undefined {
  const match = image.match(/python:([0-9.]+)/i);
  return match ? match[1] : undefined;
}

export function machine(image: string): string {
  if (langOf(image) === "node") {
    const match = image.match(/node:(\d+)/i) || image.match(/node:([0-9.]+)/i);
    const ver = match ? match[1].split(".")[0] : "22";
    return `a clean Debian machine with Node ${ver} and npm, and no Python`;
  }
  const py = pythonOf(image) ?? "3.14";
  return `a clean Debian machine with Python ${py} and pip, and no Node`;
}

export function fixTask(owner: string, r: CheckResult, errTail: string, feedback: string, facts: string[] = []): string {
  return [
    `Fix the repository ${owner}/${r.repo} so a newcomer can set it up by following its README on a clean Linux machine.`,
    `A brand-new new hire followed the README on ${machine(r.image)} and ${r.cause === "no-setup-steps" ? "found no commands to follow" : `got stuck at setup step ${r.failedStep ?? "?"}`}.`,
    `Diagnosis: ${r.cause}. ${r.summary ?? ""}`.trim(),
    ADVICE[r.cause ?? ""] ?? "Make the README's setup steps work as written.",
    r.mentor ? `Mentor's note: ${r.mentor}` : "",
    facts.length ? `Facts, checked just now: ${facts.join("; ")}. Use them.` : "",
    errTail ? `The end of the error output:\n${errTail}` : "",
    feedback,
    "Rules: make the smallest change that fixes it and nothing more (do not raise other pins); exact pins stay exact (`==`); never drop or rewrite a comment; never write a claim that is not in the files; never delete a documented step, add an alternative; never add `|| true` or `--force`; never stub or remove a package; Never touch tests. You cannot run commands or reach the network here: decide from the error and the files, edit the files, then stop.",
  ].filter(Boolean).join("\n\n");
}

export function ticketTask(owner: string, repo: string, issue: Issue, feedback: string): string {
  const linePart = issue.line ? `, line ${issue.line}` : "";
  const location = `${issue.file}${linePart}`;
  const ruleInfo = `${issue.rule} (${issue.severity.toLowerCase()} ${issue.type.toLowerCase()})`;
  return [
    `Fix one problem that SonarQube reports in ${owner}/${repo}, which works today and must keep working.`,
    `Where it is (${location}), the rule is ${ruleInfo}, and SonarQube's message is: "${issue.message}".`,
    `First read the code around the line and find out what it is meant to do, then change as little as possible, so that the problem is really gone and nothing else behaves differently.`,
    feedback || "",
    "Rules: only this problem; never silence the rule (no NOSONAR, no noqa, no disabled checks); never touch tests, requirements or the README; you cannot run commands or reach the network here.",
  ].filter(Boolean).join("\n\n");
}

export function stepCheck(before: number, after: number): string | null {
  if (after === 0) return `the changed README gives a new hire no setup commands to run (it gave ${before} before).`;
  if (after < before) return `the changed README gives a new hire ${after} setup commands; it gave ${before} before.`;
  return null;
}
