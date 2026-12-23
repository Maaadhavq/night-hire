Build `src/fix/tirion.ts`: the Fixer's step. One headless Tirion session (another one than you) edits the fix's branch, and the crew commits what it left.
Read `src/fix/types.ts`, `src/fix/job.ts`, `src/fix/records.ts`, `src/fix/models.ts`, `src/fix/task.ts`, `src/fix/change.ts`, `src/facts.ts` (only `factsFor`) and the test.

Exports:

## `lookUp(job, plan: Plan, cause: string, output: string): Promise<string[]>`

Facts for Tirion, which works without a network. Call `factsFor` with `cause`, `output`, `py` (`pythonOf` the failure's image), `files` (the text at HEAD of every top-level
`requirements*.txt`), `requirements` (the text of `requirements.txt`, or ""), `installed` (every file a step of the plan installs with `-r <file>` or `--requirement <file>`, without a leading
`./`) and `job.ops` as its second argument. When there are facts, log `FIX`, `looked up for Tirion: a; b`. Return them.

## `tirionTurn(job): Promise<Answer>`

1. Throw away what a killed run left half done: `git reset -q --hard`, then `git clean -fdq`.
2. Is it Tirion's turn? The last commit is Tirion's own (`lastTurn(job) > 0`) and nobody sent it back (no entry in `state.redos` with its sha): the turn was already taken, answer `go`.
3. All models in `fixModels()` are resting: the fix waits (see below).
4. `takeSession(nightId)` says no: log `FIX`, `Tirion's budget for tonight (<n> sessions) is used up; <fp> goes to the morning report`, save the record with status `needs-you` and the
   reason `Tirion budget for the night used up`, answer `stop`.
5. Log `FIX`. A first turn: `Tirion is fixing <fp>: <summary, else cause>` (for a ticket: `Tirion is fixing <fp> (a first ticket): …`). A later turn:
   `Tirion gets another try at <fp>, with what the last new hire hit`, or `… with what the guard refused`, or `… with what SonarQube found`, by who sent it back.
6. The task. A ticket: `ticketTask`, with the feedback on later turns. A failed setup, first turn: `fixTask` with the end of the error output and the facts. The output is in the check's
   checkpoint: `loadJson(checkpointPath(failure.runId), null)?.state?.nodes?.attempt?.content` has `errors`, `stdoutTail`, `stderrTail` (all may be missing). The end of the error output is
   `errors` (when not empty) under the words "The errors, most frequent first:" and then "The last lines:", then the last 1000 characters of stdout and the last 1200 of stderr.
   The facts come from `lookUp` with the plan at HEAD, the failure's cause and all three texts together. A failed setup, later turns: `fixTask` with an empty output and the feedback.
7. Ask Tirion. Try the models in order, skipping those that rest. One session is `job.ops.tirion({ worktreeDir: job.dir, task, timeoutSec: 1200, model })`. While it did not succeed and its
   `sessionId` starts with `sess_`, continue that same session (the same call with `resume: <sessionId>` and a short new `task`):
   - `perMinuteWait(stdoutTail)` gives seconds, at most 8 times: log `<model>'s per-minute limit: waiting <s> s, then the same Tirion session goes on`, sleep, then tell it to go on where it stopped;
   - the text says "requested permission", at most 2 times: log that nobody is awake to give permission, then tell it that it cannot run commands or reach the network and should make the change
     by editing the files.
   After that: when it failed on the daily quota, the model rests 120 minutes; when the provider was overloaded, 30 minutes. Log it and ask the next model. Anything else is the result, good or bad.
   No model left: the fix waits.
8. Save in the record: `sessionId`, `tirionStatus`, `attempt` (the number of this turn: `lastTurn(job) + 1`), `tirionTail` (the last 800 characters of its output). First replace every key in the
   output (`AIza…`, `AQ.…`, `ghp_…`, `github_pat_…`) with `[key]`. When it did not succeed, log `Tirion stopped (<status>) after <s> s: <why>`, where why is the last line that mentions
   error, denied, limit, quota, 429 or cancel, else the last line, at most 220 characters.
9. Nothing changed (`git status --porcelain` is empty and HEAD is where it was): log `Tirion made no change for <fp> (<status>); handing to you`, save `needs-you` with the reason
   `Tirion made no change`, answer `stop`.
10. Commit: `git add -A -- . :!.tirion :!.night-hire-task.lock`, then `git commit -q --allow-empty` with the subject `Night Hire: <describeChange of the staged diff>` and the body
   `Tirion session: <id>`, `Attempt: <turn>`, an empty line, `Night-Hire-Task: <fp>`. Answer `go`.

**The fix waits** when no free model can take it: log `FIX`, `no free model can take <fp> right now; it is tried again with this repo's next check`, save the record with status `waiting` and the
reason `no free model quota at the time`, give the repo's place back (`countFix(nightId, repo, -1)`) and throw `new Pause(...)`. The workflow then stays at this step.

Keep every function small: one for a session, one for choosing the model, one for the task, one for the commit.

Tests: `node --import tsx --test tests/fix-tirion.test.ts`
