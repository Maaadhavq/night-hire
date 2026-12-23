Build `src/fix/flow.ts`: a fix as one Omega workflow with loops. Then replace `src/fixer.ts` with a short file that uses it. After this task a crew killed at any moment of a fix goes on where it stopped,
and no finished work is done twice.
Read `src/runner.ts` and `src/workflow.ts` (the same pattern for a check), every file in `src/fix/`, `tests/fix-flow.test.ts`, and how `src/cli.ts` and the tests use `src/fixer.ts`.

## The workflow

```
input -> branch -> tirion -> guard -> new_hires -> pull_request -> sonarqube -> out
                     ^         |          |                            |
                     +---------+----------+----------- "retry" --------+
```

| Step (also the tool's name) | Role | Function |
| --- | --- | --- |
| `branch` | Shift Lead | `takeBranch` |
| `tirion` | Fixer | `tirionTurn` |
| `guard` | Gatekeeper | `guardFix` |
| `new_hires` | New Hires | `newHires` |
| `pull_request` | Gatekeeper | `openPullRequest` |
| `sonarqube` | Gatekeeper | `readSonarQube` |

Omega, from `@future-agi/omega-core`:

- `defineWorkflow({ id, name, outputNodeId: "out", steps, edges })` returns `{ workflow }`. Steps: `inputStep()`, `toolStep(id, toolName, { arguments: { fp: "{{input.fp}}" } })`, `outputStep("out", { input: { fp: "{{input.fp}}" } })`.
- `workflowEdge(from, to, { id, kind: "branch", condition: { path: "output.content.next", equals: "go" } })`: taken when the tool's answer has `next: "go"`. Every step has two of them: `go` to the next step (the last
  one to `out`) and `stop` to `out`. Two edges between the same steps need different `id`s. `workflowEdge("input", "branch")` has no condition.
- `workflowLoopEdge(from, "tirion", { until: { path: "output.content.again", equals: "no" }, maxPasses })`: taken as long as the answer does not have `again: "no"`. `guard` and `new_hires` loop with 6 passes,
  `sonarqube` with 4. The crew's own limits are lower; these are a safety net.
- `tool({ name, description, inputSchema, annotations: { idempotent: true }, execute })`, as in `src/tools.ts`. The input is `{ fp: string }`. Without `idempotent`, Omega does not run a step again that a kill cut off.

Each tool opens the job (`openJob(fp, ops, event)`), calls its function and returns `{ next, again: next === "retry" ? "yes" : "no" }`. When the function throws anything but a `Pause`, log `ERROR`,
`fix <fp>, step <name>: <message, at most 300 characters>`, and throw it again: the run ends, and its checkpoint stays at this step. A table of the six steps (name, description, function) keeps this short.

## `src/fix/flow.ts` exports

- `fixWorkflow()`: the workflow.
- `unfinished(fp)`: the checkpoint in `<jobDir>/checkpoint.json` when `out` is not among its `completedNodeIds`, else null. `forgetFlow(fp)`: deletes that file.
- `goesOn(fp, nightId, ops): boolean`: a fix goes on when its saved state is from this night, it is unfinished, and the project has not moved on: `git ls-remote https://github.com/<owner>/<repo> HEAD` gives the commit in
  `baseSha`. No answer from git, or no `baseSha` yet, also counts as "not moved on".
- `runFlow(fp, ops, event): Promise<void>`: runs the workflow with input `{ input: { fp } }`, or resumes it from its checkpoint. As in `src/runner.ts`: set `OMEGA_TOOL_JOURNAL_DIR` if it isn't, an `AgentWorkflowRunner` with
  `durability: "sync"`, every checkpoint saved with `saveJson`; and `maxSupersteps: 200`. When it resumes, first log (with the job's `log`) `RESUME`,
  `continued the fix <fp> after "<last finished step>"; skipped <n> finished step(s): branch, tirion`, naming each step once and without `input`.

Its parts, in this order. No function is longer than about 25 lines:

1. `STEPS`, the table: one row per step with its name, a description ("Fixer: one headless Tirion session edits the branch; the crew commits it.") and its function from the other files. `LOOPS`: how many passes `guard`, `new_hires` and `sonarqube` get.
2. `fixWorkflow()`: makes the steps and the edges from these two tables, in one loop over the rows. The `go` edge of a row leads to the next row (the last one to `out`), its `stop` edge to `out` with the id `<name>-stop`; a row in `LOOPS` also gets its loop edge to `tirion`.
3. `fixTools(ops, event)`: one Omega tool per row; all six do the same around their function.
4. `checkpointFile(fp)`, `unfinished`, `forgetFlow`, `goesOn`.
5. `runFlow`: tools, runner, then `run` or `resume`.

Omega's types are stricter than its API: cast an argument to `any` where the types complain, as `src/runner.ts` does.

## `src/fixer.ts`, new

- Re-export what others import from here: type `FixOps`; `fixTask`, `stepCheck`; `describeChange`; `dailyQuotaUsedUp`, `fixModels`, `overloaded`, `perMinuteWait`, `tirionBudget`; `networkHiccup`.
- `defaultOps: FixOps`: `sh` runs a program with `spawnSync` (utf8, 5 minutes, the environment plus `GH_TOKEN` from `GH_TOKEN` or `GITHUB_TOKEN`) and returns `{ code: status ?? 1, out: stdout + stderr }`; `tirion: runTirionFix`;
  `run: runInContainer`; `gate: gateOf`; `issues: issuesOf`; `openIssues: openIssuesOf`; `sleep` with `setTimeout`.
- `tryFix(r: CheckResult, ctx: { nightId: string; event: EventFn; owner: string }, ops = defaultOps): Promise<void>`:
  1. Only a failure with a `fingerprint` that is `confident` and whose `fixKind` is `doc` or `code`.
  2. `goesOn(r.fingerprint, …)`: run the flow; it resumes.
  3. `claim(r, nightId, log)`; null: nothing to do. Else it returns `{ fp, record }`: go on with this `fp`, under which the same problem may have been tried before; `record` is null when nobody tried it yet, and that is the usual case. When the record has a pull request, log `VERIFY`, `PR #<n> was proven with an older, weaker check: brand-new new hires try it again`.
  4. Forget an old checkpoint, save a new `JobState` (branch: the record's, else `night-hire/<repo>/<fp>`; `defaultBranch: "main"`, everything else empty), and run the flow.

Tests: `node --import tsx --test tests/fix-flow.test.ts tests/fixer-loop.test.ts tests/fixer.test.ts`
