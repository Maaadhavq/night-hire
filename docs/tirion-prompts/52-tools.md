Write `src/tools.ts` again: the five Omega tools of one check, clone, read, plan, attempt and diagnose. Every tool can run again after a kill with the same outcome, and logs one line. The planned kills, the morning letter and the proof read these lines, so their words must stay exactly as given here.
Read `src/plan.ts`, `src/mentor.ts`, `src/diagnose.ts`, `src/podman.ts` (`outcome`, `RunOpts`, `RunResult`) and `tests/tools.test.ts`.

## Exports

- Everything from `src/plan.ts` and `src/mentor.ts` (`export * from`): others import it from here.
- `type EventFn = (kind: string, repo: string | null, step: string | null, msg: string, data?: unknown) => void`
- `interface ToolDeps { event: EventFn; run?: (opts: RunOpts) => Promise<RunResult>; mentor?: (repo: string, tails: string) => Promise<string | null>; attemptTimeoutSec?: number }`. `run` is `runInContainer` unless given, `mentor` is `askMentor`.
- `ATTEMPT_SEC = 1800`: seconds one setup may take, from the first install to the running app.
- `attemptWords(r: RunResult): string`: the attempt in plain words, see `attempt` below. `outcome(r)` says whether it is ok, or an app that only waited for the keyboard.
- `makeTools(deps): unknown[]`: the five tools, in order.

A tool is `tool({ name, description, inputSchema, annotations: { idempotent: true }, execute })` from `@future-agi/omega-core` (cast its argument to `any`). Without `idempotent`, Omega does not run a step again that a kill cut off. Inputs and outputs are strings, because they travel through `{{…}}` templates; a helper makes the input schema:
an object with these string properties, all required, others allowed. One function per tool keeps them short.

| Tool | Input | What it does | It logs `STEP`, step, message |
| --- | --- | --- | --- |
| `clone_repo` | owner, repo, runId | Deletes `<workDir>/clones/<runId>`, then `git clone --depth 1 https://github.com/<owner>/<repo>` into it (`GIT`, 5 minutes); a repo that begins with `file://` is copied. A failed clone throws `git clone failed: <last 300 characters of stderr>`. Returns `dir` and `sha` (short; "local" without git) | `1/5`, `clone: <sha>` |
| `read_readme` | dir, repo | The first of `README_NAMES`, or "". `postgresFor(readme, <text of the first of ENV_EXAMPLES, or "">)` says which PostgreSQL the README asks for, as "user/database"; nothing else from the example file may be returned. Returns `readme`, `files` (top-level names, joined with commas), `database`, `hasReadme` ("true" or "false": is there any text) | `2/5`, `read: README.md (120 chars)`, or `read: no README (0 chars)`; with a database `; it asks for PostgreSQL (database shop)` after it |
| `plan_script` | readme, files, image, repo | `planSteps` and `planScript`. Returns `script`, `stepCount`, `findings` (their kinds, joined with commas), `stepsText` (one command per line) | `3/5`, `plan: 2 steps`, then `, after pip install -q uv and pip install -q poetry` when there are prereqs (as they are, joined with " and "), then `; findings: <kinds>` when there are any. Data: `{ steps: ["1. pip install …", …] }` |
| `attempt_setup` | dir, image, runId, script, stepCount, database, repo | With `stepCount` "0" nothing runs: exit code "0", failed step "0", everything else empty or "false". Else `run({ image, runId, repoDir, script, timeoutSec, database })`. Returns, as strings, `exitCode` ("0" for an app that waited for the keyboard), `timedOut`, `durationMs`, `failedStep` (`lastStep`), `stdoutTail`, `stderrTail`, `errors`, `ready`, `database` | `4/5`, `attempt: nothing to run, the README gives no commands`, or `attempt on python:3.14-slim: <attemptWords> in 28 s` |
| `diagnose_failure` | repo, exitCode, timedOut, failedStep, stdoutTail, stderrTail, errors, findings, hasReadme | see below | `5/5`, see below |

`attemptWords`: "passed (the app started and waited for keyboard input)"; "passed", then `, the app answered on port 8000` when `ready` begins with "the app answered"; "timed out"; "failed at step 1 (exit 1)". After it, unless it waited for the keyboard: " (with an empty PostgreSQL)" when `database` is "ready",
" (PostgreSQL did not start: the crew's problem)" when it is "failed".

`diagnose_failure`: passed means exit code "0" and not timed out.
- Passed, but the findings have `no-setup-steps`: nothing failed because there was nothing to follow. `noInstructions(repo, hasReadme !== "false")`; log `diagnose: no-setup-steps (doc)`; return `status: "fail"`, `failedStep: "0"`, the diagnosis (`confident` as a string) and `mentor: ""`.
- Passed: log `diagnose: nothing to diagnose, setup passed`; return `status: "pass"`, `cause: "none"`, `fixKind: "none"`, `fingerprint: ""`, `confident: "true"`, `summary: "A new hire could set it up."`.
- Failed: `diagnose(...)`, where exit code 124 also counts as timed out (`timeout` stopped one step). Only when the cause is `unknown`, ask the Mentor with stdout, stderr and errors, each on lines of their own. Log `diagnose: <cause> (<fixKind>)`, with `; Mentor: <answer>` after it if there is one.
  Return `status: "fail"`, `failedStep`, the diagnosis and `mentor`.

Tests: `node --import tsx --test tests/tools.test.ts tests/runner.test.ts tests/new-hire-cases.test.ts tests/kill-resume.test.ts`
