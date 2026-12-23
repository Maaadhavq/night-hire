Build the core of Night Hire: the Omega workflow for one repo check, resumable after a kill, and the shift loop. Rules: no
new dependencies, do not run npm (it needs the network here); test with `node --import tsx --test tests/*.test.ts` and
`npx tsc -p . --noEmit`. Do not write outside this folder except the work folder from `src/paths.ts`.

Existing modules to use (read them first): `src/paths.ts`, `src/log.ts` (`openNightLog`), `src/state.ts` (`saveJson`,
`loadJson`, `acquireLock`), `src/podman.ts` (`runInContainer`, `sweepContainers`, `pickImages`), `src/readme.ts`
(`extractSetupScript`, `toShellScript`, `failedStep`), `src/diagnose.ts` (`diagnose`), `src/models.ts` (`makeModel`,
`describeModels`). Read `node_modules/@future-agi/omega-core/dist/framework.d.ts` (`defineWorkflow`, `inputStep`,
`toolStep`, `agentStep`, `outputStep`, `tool`, `agent`, `createOmega`) and
`node_modules/@future-agi/omega-core/dist/workflow.d.ts` (`AgentWorkflowRunner`, its options `onCheckpoint`, `durability`,
`journal`, and `run` / `resume`) before writing code. Do not guess the APIs.

1. `src/tools.ts`: Omega tools made with `tool(...)`, each marked `idempotent: true` (`readOnly: true` for
   `read_readme`), each writing a night-log event:
   - `clone_repo({ owner, repo, runId })`: delete `<workDir>/clones/<runId>` if present, then
     `git clone --depth 1 https://github.com/<owner>/<repo> <workDir>/clones/<runId>`; for tests, a `repo` starting with
     `file://` copies that local folder instead. Returns `{ dir, sha }`.
   - `read_readme({ dir })`: README text (README.md, readme.md, README.rst, README) or "", plus top-level file names.
   - `plan_script({ readme, files })`: `extractSetupScript` + `toShellScript`; returns `{ script, steps, findings }`.
   - `attempt_setup({ dir, image, runId, script, timeoutSec })`: `runInContainer` (default 900 s); returns `{ exitCode,
     timedOut, durationMs, failedStep, stdoutTail, stderrTail }`, where `failedStep` is the result's `lastStep` (the
     runner records the last `::step n::` marker; long pip output pushes markers out of the tail). `exitCode === 0` means
     the setup passed.
   - `diagnose_failure({ repo, failedStep, stdoutTail, stderrTail, findings })`: `diagnose(...)`.

2. `src/workflow.ts`: `checkWorkflow` from `defineWorkflow`: input -> clone -> read -> plan -> attempt -> diagnose ->
   output (tool steps in order). Add one agent, the "Mentor", as an `agentStep` that runs only when the diagnosis is
   `unknown`: it gets the error tails and replies in one line `cause: <short>; fix: doc|code|needs-you|infra`. If the
   workflow API makes a conditional step hard, run the Mentor from the `diagnose_failure` tool through `runAgent` instead.

3. `src/runner.ts`: `runRepoCheck({ nightId, owner, repo, image, runId, log })`:
   - an `AgentWorkflowRunner` with `onCheckpoint` + `durability: "sync"` saving each checkpoint with `saveJson` to
     `<workDir>/checkpoints/<runId>.json`, and the tool journal in `<workDir>/journal/`;
   - when that checkpoint exists and the run is not finished: `resume(...)` and log `RESUME` ("continued <runId> from
     <step>, skipped <n> finished steps"); otherwise `run(...)`;
   - when done, write `<workDir>/results/<runId>.json`:
     `{ runId, repo, image, status: "pass"|"fail"|"error", failedStep, cause, fixKind, fingerprint, summary, durationMs,
     findings }` and log `RESULT`.

4. `src/shift.ts`: `runShift({ hours, owner })`:
   - lock `<workDir>/shift.lock` with a heartbeat every 30 s; `sweepContainers()` first;
   - night id: reuse the one in `<workDir>/shift.json` while that shift's end time is still ahead (a restart after a kill
     continues the same night and log); otherwise make a new one and save `{ nightId, startedAt, endsAt }`;
   - log `START` (with `describeModels()`), then work through the queue: every target in `config/targets.json` times every
     image from `pickImages(lang)`; `runId = <nightId>-<repo>-<image tag>[-c<cycle>]`; skip runIds that already have a
     result file; when a cycle is done and time remains, start the next cycle (`-c2`, `-c3`, ...);
   - one repo's error is logged as `ERROR` and the shift moves on; stop at `endsAt`, log `END`, release the lock.
   - `src/cli.ts`: `shift --hours <h>` runs it with owner `Maaadhavq`.

5. Tests (`NIGHT_HIRE_MODEL=echo`, temp work folder, fake `runInContainer`, `file://` repos, never the network):
   - `runRepoCheck` on a local fake repo writes a result and a checkpoint file;
   - resume: run once with a fake `attempt_setup` that throws (simulating a kill), then again normally: the second run
     logs `RESUME`, does not clone again, and finishes with a result;
   - `runShift` with `hours` = 0.0005 and two fake targets finishes, writes `START` and `END`, and a second shift started
     while the first holds the lock is refused.

Run the tests and the type check until both pass. Work in small steps and run the tests after each file.
