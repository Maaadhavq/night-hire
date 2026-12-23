Build `src/fix/handover.ts` (another try, or a person) and `src/fix/gatekeeper.ts` (the first look at a fix).
Read `src/fix/types.ts`, `src/fix/job.ts`, `src/fix/records.ts`, `src/fix/task.ts`, `src/guard.ts` (only what `checkFix` takes and returns) and `src/bins.ts`.

## `src/fix/handover.ts`

- `handOver(job, reason: string, comment?: string): Answer`: gives a fix to a person. Log `FIX`, `<fp> goes to you: <reason>`; save the record with status `needs-you` and the reason. When its record has
  a pull request and `NIGHT_HIRE_DRY_RUN` is not "1": also save `check: CHECK`, and comment on the pull request so nobody merges it by mistake:
  `gh pr comment <n> --repo <owner>/<repo> --body <comment>` (program `GH`, through `job.ops.sh`, in the clone). The default comment says that Night Hire checked this pull request again with brand-new
  new hires (the app has to answer on a port, with a real PostgreSQL when the README asks for one), that it did not get all the way through, that it is "not ready" (these words), and asks not to merge it yet. Answer `stop`.
- `tryAgain(job, redo: Omit<Redo, "sha">): Answer`: `sendBack(job, redo)`. Then count the job's `redos` that are not by SonarQube: with 5 or more of them, or 2 or more without progress, hand over with
  the reason `none of the <count> tries got a fresh new hire all the way through`. Otherwise return what `sendBack` answered.

## `src/fix/gatekeeper.ts`

`guardFix(job): Answer`, on the whole diff from `baseSha` to HEAD:

1. An added line that switches a checker off (`NOSONAR`, `# noqa`, `eslint-disable`, `pylint: disable`, `# type: ignore`, `@ts-ignore`, `@ts-nocheck`, `@ts-expect-error`; ignore case) goes back with
   `tryAgain`: log `GUARD`, `rejected <fp>: it silences a check: <the line, at most 120 characters>`; the feedback says that the crew's guard refused the change because this line silences a check
   instead of fixing the problem, and names the line.
2. `checkFix({ diff, readmeBefore, readmeAfter, requirementsBefore, requirementsAfter })`, with the texts at `baseSha` and at HEAD (`requirements.txt`). When it is not ok:
   - why = every violation as `<rule> (<detail>)`, joined with "; ", at most 400 characters; log `GUARD`, `rejected <fp>: <why>`;
   - a violation that is not `soft` is a cheat: hand over with the reason `cheat guard`;
   - else `tryAgain`: "The crew's guard refused your change: <why>. Correct exactly that in the files, and keep the rest of your change."
3. `stepCheck(<steps of the plan at baseSha>, <steps of the plan at HEAD>)` gives a text: log `VERIFY`, `rejected <fp>: <text>`, and `tryAgain`: the crew could not check the change: <text>; keep every
   setup command where a newcomer can copy it: in a fenced bash block, one command per line; the new hire has `machine(<the failure's image>)`.
4. Otherwise answer `go`.

Every `tryAgain` here has `by: "guard"` and `progress: false`.

Tests: `node --import tsx --test tests/fix-gatekeeper.test.ts`
