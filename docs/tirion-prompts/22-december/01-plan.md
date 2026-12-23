Plan a new project in this folder (the `night-hire` repo, Apache-2.0, already holds LICENSE and .gitignore). Plan only:
write the plan and stop. Do not create files yet. Work from this brief alone: do not run shell commands, do not use the
network, and do not write anything outside this folder (those need a person's approval, and nobody is watching this run).
Everything you need about Omega's API is listed below.

Omega facts (checked against `@future-agi/omega-core` 1.9.0 on npm): it exports `defineWorkflow`, `inputStep`, `toolStep`,
`agentStep`, `outputStep`, `AgentWorkflowRunner` (emits a `workflow.checkpointed` event; `runner.resume(workflow, input,
{ checkpoint })` continues a saved run), `OmegaRuntime`, `ToolRegistry`, `ProviderRegistry`, `createOmega`, `agent`, `tool`,
`runAgent`, `createProviderFromModel`, `chatCompletionsModel` (any OpenAI-compatible endpoint, e.g. local Ollama at
`http://127.0.0.1:11434/v1`), `ChatCompletionsCompatibleProvider`, `EchoModelProvider` (keyless tests), `SubagentSupervisor`,
`CommandSubagentRunner`, `FileSubagentSessionStore`, `LocalSandbox`, `createShellSubagentProfile` (run a CLI such as Tirion
as a supervised worker; statuses succeeded / failed / timed_out / cancelled), `FileWorkflowRunStore`, `FileTraceSink`,
`workflowRunCheckpoint`, `defineCrew`, `defineTeam`. Models: Gemini through `google:<model>` with `GEMINI_API_KEY`
(`gemini-3.5-flash-lite` and `gemma-4-31b-it` are free), local Ollama `qwen3-8b-16k` as the fallback.

## What it is

Night Hire: a team of AI agents that does one developer chore overnight, unattended. Every night a "new hire" tries to set
up each of my repos using only its README, in a brand-new container. Where it gets stuck, the crew finds out why, Tirion fixes
it on a branch, and a second, brand-new new hire must succeed from scratch before a pull request opens. In the morning I get
an honest report: which repos a stranger can run today, what was fixed, what needs me, what went wrong.

It is for the WeMakeDevs Night Shift hackathon. Hard rules:
- Node.js + TypeScript project for an **Omega** agent team. Install `@future-agi/omega-core`, `@future-agi/omega-sdk` and
  `@future-agi/omega-memory` from npm. Never install anything from the `@omega` scope (an unrelated owner).
- Reference: https://github.com/future-agi/omega, cookbook recipes 39 (crash-safe workflow), 41 (nightly scheduled agent),
  45 (triage desk with handoffs), 52 (supervise a CLI coding agent such as Tirion), 04 (OpenAI-compatible endpoint),
  09 (spend cap), 14 (default-deny tool firewall).
- Progress is saved to disk after every step, so a killed process resumes from the last saved step without redoing finished
  work. Note: `omega workflow run` saves a run only when it returns, so save checkpoints ourselves (recipe 39: on the
  `workflow.checkpointed` event, write a temp file, then rename). Omega re-runs the step that was in flight after a kill,
  so every step with an outside effect must be safe to repeat (see the table below).
- A timestamped log of every step in `runs/<night-id>/night-shift.log` (readable) and `runs/<night-id>/events.jsonl`
  (one JSON object per line, each carrying the SHA-256 of the previous line). One canonical log file per night.
- README with setup steps, `.env.example`, unit tests, and the SonarQube Cloud quality gate kept passing.

## Environment (fixed)

- WSL Ubuntu 24.04, Node 22.24, npm prefix `~/.local`. The project lives at `~/night-hire` (Linux filesystem).
  Put the crew's working data (clones, worktrees, container scratch) under `~/.night-hire/` (Linux filesystem, faster).
- Containers: rootless **podman** 4.9 (no daemon, no Docker). Images already pulled: `docker.io/library/python:3.12-slim`,
  `python:3.13-slim`, `python:3.14-slim`, `node:22-slim`. Use `--pull=never`, a label `night-hire.run=<run-id>` on every
  container, a time limit per step, and remove leftovers with that label on start.
- Model: NVIDIA's free OpenAI-compatible endpoint, `https://integrate.api.nvidia.com/v1`, key in env `NVIDIA_API_KEY`
  (loaded by the `nh` wrapper from `~/.config/night-hire/secrets.env`; never print it, never commit it). About 40 requests
  a minute. Models: `qwen/qwen4-35b-a3b` (fast) and `moonshotai/kimi-k3.1-pro` (stronger, slower). Turn off billed provider
  defaults (`providerDefaults: false`) and set a spend cap anyway.
- Targets: `<plan folder>/targets.json` (16 public repos of mine, with notes). Copy it into
  the repo as `config/targets.json`.

## The crew (Omega agents, clear roles, handoffs)

| Agent | Sees | Does | Never |
|---|---|---|---|
| Shift Lead | queue, clock, budget | picks the next repo, keeps the night inside its time and model budget | edits code |
| New Hire | the README only, plus a terminal in a fresh container | turns the README into an explicit command script (saved as evidence), runs it, records the first step that fails | reads the code |
| Mentor | code, logs, notes from past nights (`omega-memory`) | finds the cause: doc fix, code fix, needs a secret, needs a person, or infrastructure (network) | writes fixes |
| Tirion worker | one task, one worktree | makes the change (headless `tirion --prompt`, supervised as in recipe 52) | touches files outside its worktree |
| Gatekeeper | the diff and the results | cheat guard, fresh New Hire on the branch, repo tests, SonarQube gate, opens the PR | merges or pushes to the default branch |
| Reporter | saved state only | morning report and evidence pack | invents numbers |

**Deterministic first, model second** (the model is free but slow and rate-limited):
- New Hire: run the README's fenced shell code blocks as written, in order, in one shell session (so `source venv/bin/activate`
  works); ask the model only to turn prose steps ("install the dependencies") into commands, and mark those "inferred".
  Windows-only commands (`py`, `.bat`, `venv\Scripts\activate`) are a finding, translated for Linux and marked. A server that
  never exits (`uvicorn`, `streamlit run`, `npm start`) succeeds when its port answers or a ready line appears, then is stopped.
  Cache the script by README hash.
- Mentor: a rule table for common failures first (no wheel / build failed for this Python version, missing system library,
  missing environment variable or secret, command not found, port never opened, network or registry timeout); the model only
  for the rest. Cache by failure fingerprint (repo + step + normalised error).
- If the model is down or out of quota, the New Hire keeps checking repos and diagnosis waits. The night never stops for it.

## Steps per repo, and why each is safe to repeat after a kill

| Step | Outside effect | Safe on repeat because |
|---|---|---|
| 1 clone | fresh folder | re-clone into a new folder named by run + step |
| 2 read | model call | cached by README hash |
| 3 attempt | container | labelled; orphans removed on start |
| 4 diagnose | model call | cached by failure fingerprint |
| 5 fix | Tirion edits + commit | worktree reset to base before a re-run; a commit with trailer `Night-Hire-Task: <id>` means done, skip |
| 6 verify | container + SonarQube wait | read-only |
| 7 propose | pull request | look up an open PR on branch `night-hire/<repo>/<fingerprint>` first; update it instead of opening another |

Cheat guard (Gatekeeper sends these to "needs you", never to a PR): a removed or skipped documented step; `|| true`, `--force`,
`--no-deps`, `--ignore-requires-python`, `continue-on-error`; a new local module whose name shadows a package; `try/except
ImportError` wrappers; deleted or skipped tests; a lowered version floor; a dependency removed; a Windows command replaced
instead of given an alternative.

Proof of a fix = all of: a brand-new New Hire on the branch gets from clone to running; the repo's own tests pass; the
SonarQube gate passes on the PR (or the report says the PR was docs-only).

## Build in two phases (plan both, build phase 1 first)

**Phase 1, tonight: "check mode"** (steps 1 to 4 only, no fixes, no PRs):
project skeleton; config; checkpointed Omega workflow with our own saver; hash-chained log; podman runner; New Hire;
Mentor rules + model fallback; Shift Lead loop with `--hours N` that keeps cycling (Python 3.12 / 3.13 / 3.14 matrix,
then re-checks) until the shift ends; a lock file so two copies never run; `npm run shift -- --mode check --hours 6.5`;
`npm run replay` (keyless: scripted model, a tiny bundled target, a planned kill and a resume, no containers needed:
temp folder + fresh venv); tests for the parts that don't need containers.

**Phase 2, tomorrow: "fix mode"**: Tirion worker (recipe 52), Gatekeeper with cheat guard and SonarQube gate (read
`api/qualitygates/project_status` for the PR), PR step through `gh`, Reporter (morning report as markdown + one-page HTML +
GitHub issue), chaos plan (random pre-armed `kill -9`s that wait until the crew is mid-work).

## What I want from this plan

1. The file layout and what each file does.
2. How the Omega pieces map to the agents and steps above (which APIs, which recipes), and how resume works.
3. The order to build phase 1 in small, testable pieces (each piece small enough for one Tirion build session).
4. Risks you see, and anything in this brief you think is wrong.
