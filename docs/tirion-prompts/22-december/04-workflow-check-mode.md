Build piece 3 of Night Hire: the Omega workflow for "check mode" and the shift loop. Do not add dependencies, do not run
npm (it needs the network here); test with `node --import tsx --test tests/*.test.ts` and `npx tsc -p . --noEmit`.
Do not write outside this folder except under the work folder from `src/paths.ts`.

Read these type definitions before writing code (they are the truth; do not guess APIs):
`node_modules/@future-agi/omega-core/dist/framework.d.ts` (defineWorkflow, inputStep, toolStep, agentStep, outputStep,
workflowEdge, tool, agent, createOmega, chatCompletionsModel, modelRouter, echoModel) and
`node_modules/@future-agi/omega-core/dist/workflow.d.ts` (AgentWorkflowRunner and AgentWorkflowRunnerOptions: `onCheckpoint`,
`durability: "sync"`, `journal`, `run(workflow, input)`, `resume(workflow, input, { checkpoint })`).

1. `src/models.ts`: `makeModel()` returns an Omega model provider:
   - main: Gemma 4 on Google (`createProviderFromModel("google:gemma-4-31b-it")`, key from `GEMINI_API_KEY`);
   - fallback: local Ollama through `chatCompletionsModel` with base URL `http://127.0.0.1:11434/v1` and model
     `qwen3-8b-16k`;
   - combined with `modelRouter({ providers: [main, fallback] })` so a 429 or an outage on the main one moves to the
     fallback. With `NIGHT_HIRE_MODEL=echo` (used by tests and `npm run replay`) return `echoModel()` instead.
   - Keep billed provider extras off and make the model choice visible in the log (`MODEL` event naming which provider
     answered when you can tell).

2. `src/tools.ts`: Omega tools (with `tool(...)`), each marked `idempotent: true` (and `readOnly: true` where true), each
   writing a log event:
   - `clone_repo({ repo, runId, step })`: fresh `git clone --depth 1 https://github.com/<owner>/<repo>` into
     `<workDir>/clones/<runId>/<repo>-<step>` (delete that folder first if it exists, so a re-run after a kill is safe).
     Returns the path and the commit SHA.
   - `read_readme({ dir })`: returns the README text (README.md, readme.md, README.rst, README) or "" and the list of
     top-level files.
   - `attempt_setup({ dir, image, runId, script, timeoutSec })`: calls `runInContainer` from `src/podman.ts`; returns
     exit code, timed out, duration, the failed step from `failedStep(stdout)`, and the tails.
   - `diagnose_rules({ stdoutTail, stderrTail, findings })`: the Mentor's deterministic rule table, returns
     `{ cause, fixKind, fingerprint, confident }`. Causes: `no-wheel-for-python` (text like "Failed to build",
     "requires a different Python", "No matching distribution", "maturin", "pg_config"), `missing-system-library`
     ("fatal error: ...h: No such file", "command 'gcc' failed"), `needs-secret` (KeyError on an env var, "API key",
     finding `needs-secret`), `command-not-found` ("command not found", "No such file or directory" for a command),
     `port-never-opened`, `network` (timeouts, "Temporary failure in name resolution", "ReadTimeoutError"),
     `no-setup-steps` (finding), `windows-only` (finding), else `unknown`. `fixKind` is `doc`, `code`, `needs-you` or
     `infra`. `fingerprint` = sha256 of `repo + step + cause + first error line with numbers removed`, first 12 hex.

3. `src/workflow.ts`: `checkWorkflow` built with `defineWorkflow`: input -> clone (toolStep) -> read (toolStep) -> plan
   script (a toolStep that calls `extractSetupScript` + `toShellScript`; when the README has prose-only setup, an agentStep
   "New Hire" may turn prose into commands, but only if `extractSetupScript` found no commands) -> attempt (toolStep) ->
   diagnose (toolStep `diagnose_rules`, then an agentStep "Mentor" only when the cause is `unknown`, asked for one line:
   cause and fix kind) -> output. Agents: "New Hire" (instructions: you only see the README; reply with shell commands, one
   per line, nothing else) and "Mentor" (you see the error tail; reply `cause: ...; fix: doc|code|needs-you|infra`).

4. `src/runner.ts`: `runRepoCheck({ nightId, repo, lang, image, runId })`:
   - builds an `AgentWorkflowRunner` with `onCheckpoint` + `durability: "sync"` that saves each checkpoint with
     `saveJson` to `<workDir>/checkpoints/<runId>.json`, and a tool `journal` folder `<workDir>/journal/`;
   - if that checkpoint file exists and is not finished, calls `resume(...)` (log `RESUME` with the step it continues
     from and how many steps it skips), else `run(...)`;
   - on finish writes `<workDir>/results/<runId>.json` (status, failed step, cause, fixKind, fingerprint, duration).

5. `src/shift.ts`: `runShift({ hours, mode: "check" })`:
   - takes the lock (heartbeat every 30 s), sweeps leftover containers, opens the night log (reuse the night id stored in
     `<workDir>/shift.json` if a shift is in progress, so a restart continues the same night and log);
   - queue = every target x every image for its language (`pickImages`), runId = `<nightId>-<repo>-<image tag>`;
   - for each runId without a result file: `runRepoCheck`; between cycles, when all are done and time remains, start a new
     cycle (runId gets `-c2`, `-c3` ...) so the night keeps working until `hours` have passed; then write `END`;
   - every step logs to the night log; an uncaught error in one repo is logged as `ERROR` and the shift moves on.
   - `src/cli.ts shift --hours 6.5` runs it.

6. Tests (with `NIGHT_HIRE_MODEL=echo`, a fake podman spawn and a temp work folder, never the network):
   - `diagnose_rules` maps each sample error to the right cause and gives a stable fingerprint;
   - `runRepoCheck` on a fake local repo folder (skip cloning: allow `clone_repo` to copy a local path when the repo
     string starts with `file://`) writes a result and checkpoints;
   - resume: write a checkpoint that stops after `read`, call `runRepoCheck` again, and check it resumes (does not clone
     again) and finishes.

Run the tests and the type check until both pass.
