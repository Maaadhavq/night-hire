Write `src/workflow.ts` and `src/runner.ts` again: one new hire's check as an Omega workflow that survives a `kill -9` at any moment. Read `src/tools.ts` (the five tools, their inputs and what they return), `src/state.ts`, and `tests/kill-resume.test.ts`, which really kills it.

## `src/workflow.ts`: `checkWorkflow()`

`defineWorkflow({ id: "night-hire-check", name, description, steps })` from `@future-agi/omega-core` returns `{ workflow }`; return the workflow. Steps run one after the other: `inputStep()`, five `toolStep(id, toolName, { arguments })`, and `outputStep("out", { inputFrom: "nodes.diagnose" })`.

| Step | Tool | Arguments: from the input `{{input.x}}`, from an earlier step `{{nodes.<step>.content.x}}` |
| --- | --- | --- |
| `clone` | `clone_repo` | input: owner, repo, runId. Also `retry: { maxAttempts: 3, backoffMs: 5000 }` |
| `read` | `read_readme` | clone: dir; input: repo |
| `plan` | `plan_script` | read: readme, files; input: image, repo |
| `attempt` | `attempt_setup` | clone: dir; plan: script, stepCount; read: database; input: image, runId, repo |
| `diagnose` | `diagnose_failure` | attempt: exitCode, timedOut, failedStep, stdoutTail, stderrTail, errors; plan: findings; read: hasReadme; input: repo |

## `src/runner.ts`

- `interface RepoCheck { nightId: string; owner: string; repo: string; image: string; runId: string }`
- `interface CheckResult`: `runId`, `repo`, `image`, `status: "pass" | "fail" | "error"`, `finishedAt`; optional `failedStep`, `cause`, `fixKind`, `fingerprint`, `confident: boolean`, `summary`, `mentor`, `findings: { kind: string; detail?: string }[]`, `durationMs: number` (this whole run), `resumed: boolean`,
  `commit` (short hash of what was checked), `ready`, `database`. The others are strings. One line of comment where a name doesn't say it all.
- `checkpointPath(runId)`: `<workDir>/checkpoints/<runId>.json`; `resultPath(runId)`: `<workDir>/results/<runId>.json`.
- `runRepoCheck(check, deps: ToolDeps): Promise<CheckResult>`:
  1. Set `OMEGA_TOOL_JOURNAL_DIR` to `<workDir>/journal` unless it is set: Omega then replays tool calls that finished instead of making them again.
  2. An `OmegaRuntime({ tools, providers })` with a `ToolRegistry` that has `makeTools(deps)`, and `new ProviderRegistry().register(echoModel())` (no step of the workflow asks a model itself). An `AgentWorkflowRunner({ runtime, durability: "sync", onCheckpoint })` that saves every checkpoint with `saveJson`, which never leaves half a file.
     Omega's option types are stricter than its API: cast to `any` where needed.
  3. Input: `{ input: { owner, repo, image, runId } }`. When a checkpoint is there and its `completedNodeIds` do not have `out`, log `RESUME`, `continued <runId> after "plan"; skipped 3 finished step(s): clone, read, plan` (the finished steps without `input`; `after "start"` and `none` when there are none),
     and `runner.resume(workflow, input, { checkpoint })`. Else `runner.run(workflow, input)`.
  4. The answer is in `out.output.content`; a run whose `out.status` is not "succeeded" is an `error`: cause `crew-error`, fix kind `infra`, summary `The check itself failed: <error or output as JSON, 200 characters>`. Empty strings become `undefined`; `confident` is a string in the answer.
  5. From the last checkpoint (`state.nodes.<step>.content`): `commit` is the clone's `sha` unless it is "local"; `findings` are the plan's kinds, split at commas; `ready` and `database` are the attempt's, if not empty.
  6. A finished check: save the result, then log `RESULT`, `pass on python:3.14-slim` or `fail: no-wheel-for-python on python:3.14-slim`, with the result as data. An error is not saved, so it is tried again: log `ERROR` with the summary. Return the result.

Tests: `node --import tsx --test tests/check-result.test.ts tests/runner.test.ts tests/kill-resume.test.ts tests/tools.test.ts tests/plug.test.ts`
