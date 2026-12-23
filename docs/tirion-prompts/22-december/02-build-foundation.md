Build piece 1 of Night Hire (the foundation). Keep it small and make the tests pass before you finish.

Facts you can rely on (checked against the installed packages):
- Node 22.24 in WSL; this folder is the repo (`~/night-hire`).
- `@future-agi/omega-core` 1.9.0 exports (among others): `defineWorkflow`, `inputStep`, `toolStep`, `agentStep`,
  `outputStep`, `AgentWorkflowRunner`, `OmegaRuntime`, `ToolRegistry`, `ProviderRegistry`, `createOmega`, `agent`, `tool`,
  `runAgent`, `createProviderFromModel`, `chatCompletionsModel`, `ChatCompletionsCompatibleProvider`, `EchoModelProvider`,
  `SubagentSupervisor`, `CommandSubagentRunner`, `FileSubagentSessionStore`, `LocalSandbox`, `createShellSubagentProfile`,
  `FileWorkflowRunStore`, `FileTraceSink`, `workflowRunCheckpoint`. Import them from `@future-agi/omega-core`
  (never from `@omega/...`).

Do exactly this:

1. `package.json`: `"type": "module"`, `"engines": { "node": ">=22.18" }`, license Apache-2.0. Dependencies:
   `@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`. Dev dependencies: `typescript`, `tsx`,
   `@types/node`. Scripts: `build` (tsc), `test` (`node --import tsx --test test/*.test.ts`), `shift`
   (`tsx src/cli.ts shift`), `replay` (`tsx src/cli.ts replay`). Run `npm install`.
2. `tsconfig.json`: strict, ES2022, NodeNext modules, outDir `dist`.
3. `config/targets.json`: copy `<plan folder>/targets.json` as is.
4. `src/paths.ts`: the repo's `runs/` folder; the working folder `~/.night-hire/` (clones, worktrees, state) created if
   missing.
5. `src/log.ts`: a night log. `openNightLog(nightId)` creates `runs/<nightId>/night-shift.log` (one readable line per event:
   `2026-12-22 23:04:11 IST  STEP  employee-management-api  3/7 attempt: py3.14 pip install failed`) and
   `runs/<nightId>/events.jsonl` (one JSON object per line with `ts`, `kind`, `repo`, `step`, `msg`, `data`, and `prev`,
   the SHA-256 of the previous JSONL line, `"genesis"` for the first). Append only; flush every line. A `verifyChain(file)`
   function that recomputes the chain and reports the first broken line.
6. `src/state.ts`: a checkpoint store. `saveJson(path, value)` writes to `path.tmp` then renames (never a half-written
   file). `loadJson(path, fallback)`. A shift lock: `acquireLock(path)` writes `{pid, startedAt, heartbeatAt}` and refuses if
   another live process holds it (check the pid; a lock older than 2 minutes without a heartbeat is stale and may be taken);
   `heartbeat()` and `releaseLock()`.
7. `src/cli.ts`: `shift` and `replay` commands that for now only open the log, write a `START` and an `END` event, and exit.
8. Tests (`test/log.test.ts`, `test/state.test.ts`): the chain verifies, a tampered line is caught, an interrupted
   `saveJson` leaves the old file intact, a second lock is refused while the first is alive, a stale lock is taken.
9. `.env.example` (GEMINI_API_KEY, SONAR_TOKEN, GITHUB_TOKEN as blanks; never real values) and a short `README.md`
   (what Night Hire is in two sentences, how to install, how to run the tests; say "Built with Tirion; Claude Code helped
   with planning and prompts").

Do not build agents, containers or model calls yet. Run `npm test` and finish only when it passes. Do not commit.
