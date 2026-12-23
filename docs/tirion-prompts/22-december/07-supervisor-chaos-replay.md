Add the night runner (with the pull-the-plug chaos plan) and the keyless replay to Night Hire. Rules: no new dependencies,
do not run npm (it needs the network here); test with `node --import tsx --test tests/*.test.ts` and
`npx tsc -p . --noEmit`. Do not write outside this folder. Do not change `src/runner.ts`, `src/shift.ts`, `src/tools.ts`,
`src/workflow.ts`.

APIs that exist (read the files):
- `npx tsx src/cli.ts shift --hours <h> --mode fix|check` runs a shift; a restart continues the same night
  (night id kept in `~/.night-hire/shift.json` as `{ nightId, startedAt, endsAt }`).
- `npx tsx src/cli.ts note <KIND> <message>` appends an event to the current night's log.
- `npx tsx src/cli.ts report` writes `runs/<night>/morning-report.md` and `.html` and prints the markdown.
- `runRepoCheck(check, deps)` in `src/runner.ts`: `check = { nightId, owner, repo, image, runId }`,
  `deps = { event(kind, repo, step, msg, data?), run?(opts) => Promise<{ exitCode, timedOut, durationMs, lastStep,
  stdoutTail, stderrTail }>, mentor?(repo, tails) => Promise<string | null> }`. A `repo` starting with `file://` is copied
  from that local folder instead of cloned. If `run` throws, the check ends with status `error` and its checkpoint stays;
  calling `runRepoCheck` again with the same `runId` resumes it and logs `RESUME`.
- `buildMorningReport({ nightId, runsDir, workDir })` in `src/report.ts`; `openNightLog(nightId, runsDir)` in
  `src/log.ts`; `runsDir`, `workDir` in `src/paths.ts` (overridable with `NIGHT_HIRE_RUNS_DIR`, `NIGHT_HIRE_WORK_DIR`).

1. `bin/night-shift.sh <hours> [--chaos <n>] [--mode fix|check]` (bash, `set -u`, executable):
   - load `~/.config/night-hire/secrets.env` with `set -a; . file; set +a` (never echo it); `export GH_TOKEN="$GITHUB_TOKEN"`.
   - compute `ENDS_AT` (epoch seconds) = now + hours; write it to `~/.night-hire/supervisor.json`.
   - loop while now < ENDS_AT: start `setsid npx tsx src/cli.ts shift --hours <remaining hours, decimals> --mode <mode>`
     in the background, remember its PID (the process group id is the same, thanks to setsid), `wait` for it. If it ended
     before ENDS_AT, run `npx tsx src/cli.ts note RESTART "shift process ended (exit <code>); restarting in 10 s"`,
     sleep 10, start again.
   - every 60 minutes and once at the end: `npx tsx src/cli.ts report > /dev/null`.
   - every 30 minutes and once at the end: copy `runs/<night>/` into a separate clone or `git worktree` at
     `~/.night-hire/evidence` on branch `evidence/<night>`, commit `evidence: <HH:MM IST>` and `git push origin
     evidence/<night>` (git credentials are already set up). Never commit anything outside `runs/`.
   - at the end: `gh issue create --repo Maaadhavq/night-hire --title "Morning report, <date>" --body-file
     runs/<night>/morning-report.md`.
   - chaos (`--chaos n`, default 0): at start pick n random times between 40 minutes after start and 40 minutes before
     ENDS_AT, save them to `runs/<night>/chaos-plan.json` (when the night folder exists; else
     `~/.night-hire/chaos-plan.json`, copied later), and run a background loop: at each time, wait until the night log's
     last line is younger than 60 seconds (the crew is mid-work), then `kill -9 -<PGID>` of the running shift and write
     `npx tsx src/cli.ts note CHAOS "planned kill -9 #<k> at <HH:MM:SS IST>"`. The main loop then restarts the shift.
2. `src/cli.ts replay` (keyless, no containers, no network, under a minute): set `NIGHT_HIRE_MODEL=echo`, point
   `NIGHT_HIRE_WORK_DIR` and `NIGHT_HIRE_RUNS_DIR` at a fresh temp folder, then run `runRepoCheck` on
   `file://<repo>/examples/replay-repo` with a fake `run` that throws `"planned kill -9 (replay)"` the first time and then
   returns a failed pip install (`exitCode: 1`, stderr `Failed to build installable wheels ... pydantic-core`), call it a
   second time with the same `runId` (it resumes), print the lines of the night log, then build and print the morning
   report. Add `examples/replay-repo/README.md` (a short README whose setup is `pip install -r requirements.txt` in a
   bash block) and `examples/replay-repo/requirements.txt` (`pydantic==2.10.4`). Use dynamic `import()` after setting
   the env vars, because `src/paths.ts` reads them at import time.
3. Tests: `tests/replay.test.ts` runs the replay function (export it from a new `src/replay.ts`, called by the CLI) and
   checks that the log contains `RESUME` and the report says `1 need you`.

Run the tests and the type check until both pass.
