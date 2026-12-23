Build the first three small files of the new fix flow in `src/fix/`. The old `src/fixer.ts` stays as it is for now.
Read `src/podman.ts`, `src/worker.ts`, `src/facts.ts`, `src/runner.ts` and `src/state.ts` for the types you import.

## 1. `src/fix/types.ts`: the words the fix flow shares

Only types, plus one class. Import types with `import type`.

- `Issue`: one problem SonarQube reports: `key, rule, severity, type, message, file` (strings), `line?` and `effortMin?` (numbers).
- `PullRequest`: `number`, `url`.
- `FixOps extends FactOps` (from `../facts.js`): everything a fix does to the outside world, so tests can replace it:
  - `sh(cmd: string, args: string[], cwd?: string) => { code: number; out: string }`
  - `tirion(o: RunTirionFixOptions) => Promise<RunTirionFixResult>` (from `../worker.js`)
  - `run(o: RunOpts) => Promise<RunResult>` (from `../podman.js`)
  - `gate(project: string, pr: number, sha: string) => Promise<string>`: SonarQube's gate for one commit
  - `issues?(project: string, pr: number) => Promise<Issue[]>`: open issues on a pull request
  - `openIssues?(project: string) => Promise<Issue[]>`: open issues on the default branch
  - `sleep(ms: number) => Promise<void>`
- `Redo`: a verdict that sends one commit back to Tirion: `sha`, `by: "guard" | "new hires" | "sonarqube"`, `feedback`, `progress: boolean`.
- `JobState`: what a fix remembers on disk: `fp`, `nightId`, `owner`, `branch` (strings), `failure: CheckResult` (from `../runner.js`),
  `ticket?: Issue`, `defaultBranch`, `baseSha` (strings), `redos: Redo[]`, `left: number` (setup steps that were still to go),
  `seen: string[]` (problems met so far), `receipts: Record<string, unknown>` (finished pieces of work),
  `proven?: { sha: string; proofs: string[]; provenOn: string[]; ms?: number }`, `pr?: PullRequest`.
- `Job`: `state: JobState`, `base: string`, `dir: string` (the clone), `ops: FixOps`, `log: (kind: string, msg: string, data?: unknown) => void`.
- `Answer`: `{ next: "go" | "retry" | "stop" }`: a step's answer, which decides the next edge of the workflow.
- `export class Pause extends Error {}`: thrown when a fix has to wait and goes on later at the same step.

## 2. `src/fix/models.ts`: Tirion's free models

Files live in `path.join(workDir, "fixes")` (`workDir` from `../paths.js`).

- `fixModels(): string[]`: the environment variable `NIGHT_HIRE_FIX_MODELS` split at commas, trimmed, empty ones dropped; by default
  `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3-flash-preview`. Read it on every call.
- `dailyQuotaUsedUp(text)`: true when a model stopped on its free quota for the DAY. The text names a quota (`RESOURCE_EXHAUSTED`,
  "exceeded your current quota", "quota exceeded") and a day ("PerDay", "per day", "retry in 14h", or "limit: 500", 1000 or 1500), and
  does not name a minute ("PerMinute", "per minute"). Ignore case.
- `perMinuteWait(text): number | null`: seconds to wait after a per-minute limit. Null when it is the daily quota or no limit at all (a limit is
  `RESOURCE_EXHAUSTED`, "exceeded your current quota", "rate limit" or 429). Take the seconds from "wait 58s" or "retry in 57.4s", rounded up;
  60 when there are none. Add 5, and never return more than 120.
- `overloaded(text)`: true when the provider was too busy: "high demand", "overloaded", "UNAVAILABLE", "server error", or the numbers 500,
  502 or 503. A quota message is never "overloaded": "RESOURCE_EXHAUSTED ... limit: 500" is a quota of 500, not an error 500.
- `rest(nightId, model, minutes)` and `isResting(nightId, model)`: a model takes a break until a point in time. Saved in `quota-<nightId>.json` as
  `{ [model]: millisecondsSince1970 }`; other models in the file stay.
- `tirionBudget(): number`: `NIGHT_HIRE_TIRION_BUDGET`, else 18. `takeSession(nightId): boolean` counts one session in `tirion-budget-<nightId>.json`
  as `{ used: n }`; false, without counting, when the budget is used up.

## 3. `src/fix/change.ts`: a diff in a few words

`describeChange(diff: string): string`, for commit messages and pull request titles. `diff` is `git diff` text with one or more files.

- For every file named `requirements*.txt`, in any folder, each added line that starts with a letter or digit gives one part. Find the removed
  line for the same package (names compared in lower case, up to the first of space, `[`, `<`, `=`, `>`, `!`, `~`, `;`, `#`):
  - no removed line: `add psycopg[binary]` (without a trailing comment);
  - both pinned with `==`: `raise pydantic from 2.10.4 to 2.12.0`;
  - anything else: ``change pandas to `pandas>=2.0.0,<3` ``.
- No such part, but a README changed: ``README: add `sudo apt-get install -y libgomp1` `` with the first added line that is a command (starts with
  sudo, apt, pip, npm, npx, python, uv, export or cp), else `README: make the setup steps clearer`. A README that is a new file:
  `add a README with setup steps`.
- Nothing of that: `change app.py, b.py` with the changed files.
- Join different parts with ", ", never name the same change twice, at most 4 of them and at most 110 characters: leave whole parts out at the end instead of cutting one in two (only a first part that is too long by itself is cut).

Tests: `node --import tsx --test tests/fix-models.test.ts tests/fix-change.test.ts`
