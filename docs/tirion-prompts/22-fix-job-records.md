Build two files of the fix flow: `src/fix/job.ts` (one fix on disk) and `src/fix/records.ts` (what the morning report reads).
Read `src/fix/types.ts`, `src/bins.ts`, `src/paths.ts`, `src/state.ts`, `src/tools.ts` (`planSteps`, `langOf`, `README_NAMES`, `ENV_EXAMPLES`, types `EventFn` and `Plan`),
`src/readme.ts` (only `postgresFor`) and `src/runner.ts` (`resultPath`, `CheckResult`).

## `src/fix/job.ts`

One fix lives in `<workDir>/fixes/<fp>/`: `job.json` (its `JobState`) and `repo/` (its clone).

- `jobDir(fp)`; `loadState(fp): JobState | null`; `saveState(state)`.
- `openJob(fp, ops: FixOps, event: EventFn): Job`: loads the state (throws `fix <fp> has no saved state` when there is none); `base` is `jobDir(fp)`, `dir` is its `repo`
  folder; `log(kind, msg, data)` calls `event(kind, <the failure's repo>, null, msg, data)`.
- `once<T>(job, name: string, work: () => Promise<T>): Promise<T>`: does a piece of work once. A finished one leaves a receipt: `state.receipts[name]` holds its result, and the
  state is saved. When the receipt is already there, return it without working. No receipt when `work` throws. This is what stops a restarted crew from repeating finished work.
- `git(job, ...args)`: runs `GIT` in the clone through `job.ops.sh` and returns `{ code, out }`.
- `headSha(job)`: the full commit id. `wholeDiff(job)`: `git diff <baseSha>..HEAD`. `filesAt(job, rev)`: top-level names at a commit (`git ls-tree --name-only`).
  `fileAt(job, rev, name)`: a file's text at a commit, `""` when it does not exist. `readmeAt(job, rev)`: the first of `README_NAMES` that exists there, else `""`.
- `planAt(job, rev): { plan: Plan; database: string }`: what a new hire would follow at that commit: `planSteps(readme, files, langOf(<the failure's image>))`, and
  `postgresFor(readme, <text of the first ENV_EXAMPLES file that exists, else "">)`.
- `lastTurn(job): number`: which of Tirion's turns made the last commit. 0 unless the commit message holds `Night-Hire-Task: <this fp>`; then the number of its line
  `Attempt: <n>`, or 1 when it has none.
- `sendBack(job, redo: Omit<Redo, "sha">): Answer`: adds `{ sha: headSha, ...redo }` to `state.redos`, unless that commit is already in there, saves, and answers `retry`.
- `takeBranch(job): Answer`: a fresh start for the fix.
  1. Delete the old clone and clone `https://github.com/<owner>/<repo>` again (`git clone -q <url> <dir>`). Throw `clone failed` when git fails.
  2. Remember `defaultBranch` (`git symbolic-ref --short HEAD`, or "main") and `baseSha`.
  3. Check out `state.branch`. When the remote already has it (`git ls-remote --heads origin <branch>`; a killed run pushed it), start from `origin/<branch>`.
  4. `left` = the number of steps of the plan at `baseSha` minus the failure's `failedStep` (0 when there is none); `seen` = [`<cause>|<summary>`] of the failure.
  5. Save, and answer `go`.

## `src/fix/records.ts`

Records are `<workDir>/fixes/<fp>.json`, one per failure. The report and older nights read them, so keep the field names.

- `CHECK = 2`: how strict the new hire's check is. Raised when it gets stricter, so that an open pull request proven with an older check is proven again.
- `loadRecord(fp)`: the record or null. `saveRecord(job, patch: object)`: merges into the record: what was there, then `fingerprint` (the fp), `repo`, `branch`, `cause` (from the
  job's failure), `ticket` when the job has one, then the patch.
- `countFix(nightId, repo, by): number`: fixes started tonight per repo, in `attempts-<nightId>.json` as `{ [repo]: n }`. Adds `by` (which may be 0 or -1), never goes below 0,
  returns the new number, and writes only when `by` is not 0.
- `claim(r: CheckResult, nightId, log): { fp: string; record: any } | null`: takes a failure on, or says why not. `log` is `(kind, msg) => void`.
  1. The record is the failure's own (`r.fingerprint`), else that of another fix of the same repo that has a pull request proven on `r.image` (its `provenOn` list, or `[verifiedOn]` in old
     records). Never a record with a `ticket`: a ticket does not fix the setup. Only files named with 12 hex digits are records. The fix's fp is the record's `fingerprint`, else the failure's.
  2. It has a pull request and `check` (1 when missing) is at least `CHECK`: log `SKIP`, `fix <fp> already open as PR #<n>`, and return null. If the failure had no record of its own, save one for
     it: a copy with its own `fingerprint` and `sameAs: <fp>`.
  3. No pull request, and its status is `needs-you` or `dry-run-verified`: log `SKIP`, `fix <fp> already handed to you` or `fix <fp> already verified in a dry run`, return null.
  4. At most 3 fixes per repo and night: null when `countFix(…, 0)` is 3 or more. Else count it and return `{ fp, record }` (record is null for a new failure).
- `recordPullRequest(job, pr: PullRequest, title: string)`: saves `status: "pr-open"`, `pr`, `title`, `check: CHECK`, `verifiedOn` (the failure's image), `provenOn` and `verifyMs` (from
  `state.proven`). Unless the job is a ticket, the check's own result file (`resultPath(failure.runId)`), if it exists, gets `pr` and `fixedBy: "tirion"`. When the failure's `fingerprint` is not the
  job's fp, that fingerprint gets a copy of the record with `fingerprint` and `sameAs: <fp>`.

Tests: `node --import tsx --test tests/fix-job.test.ts tests/fix-records.test.ts`
