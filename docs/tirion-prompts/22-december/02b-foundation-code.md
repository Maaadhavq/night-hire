Build piece 1b of Night Hire: the foundation code and its tests. Dependencies are already installed (`node_modules`).
Do not run `npm install` or anything that needs the network, and do not write outside this folder.

Write these files (TypeScript, ES modules, Node 22 built-ins only; no new dependencies):

1. `src/paths.ts`
   - `repoRoot` (this folder), `runsDir` (`<repoRoot>/runs`), `workDir` (`$HOME/.night-hire`, created if missing).
   - `nightDir(nightId)` returns `<runsDir>/<nightId>` and creates it.
   - `newNightId(now = new Date())` returns `night-YYYYMMDD-HHMM` in IST (UTC+5:30).

2. `src/log.ts`
   - `openNightLog(nightId)` returns an object with `event(kind, repo, step, msg, data?)` and `close()`.
   - Each event appends one line to `runs/<nightId>/night-shift.log` in this form (IST, fixed-width kind):
     `2026-12-22 23:04:11 IST  STEP     employee-management-api  3/7 attempt: py3.14 pip install failed`
     (use `-` when there is no repo or step).
   - and one JSON line to `runs/<nightId>/events.jsonl`: `{"seq":n,"ts":"<ISO UTC>","kind":...,"repo":...,"step":...,
     "msg":...,"data":...,"prev":"<sha256 hex of the previous JSONL line, or genesis>"}`. Use `fs.appendFileSync` so every
     line is on disk before `event` returns. If the files already exist (a resumed night), continue the chain from the last
     line instead of restarting it.
   - `verifyChain(jsonlPath)` returns `{ ok: true, lines }` or `{ ok: false, brokenAt }` (1-based line number).

3. `src/state.ts`
   - `saveJson(path, value)`: write `path + ".tmp"`, then `fs.renameSync` to `path`.
   - `loadJson(path, fallback)`: parse if the file exists, else return `fallback`.
   - `acquireLock(lockPath)`: create it with `{pid, startedAt, heartbeatAt}`. If it exists and the pid in it is alive
     (`process.kill(pid, 0)` does not throw) and its `heartbeatAt` is under 120 seconds old, throw
     `Error("another shift is running")`. Otherwise take it over. Return `{ heartbeat(), release() }`.

4. `src/cli.ts`
   - `tsx src/cli.ts shift` and `tsx src/cli.ts replay`: for now each one opens a night log, takes the lock at
     `~/.night-hire/shift.lock`, writes a `START` event and an `END` event, releases the lock and exits 0.

5. Tests with `node:test` and `node:assert/strict`, writing only to `fs.mkdtempSync(os.tmpdir())` folders:
   - `tests/log.test.ts`: three events give three readable lines and a chain that verifies; editing the middle JSON line
     makes `verifyChain` report line 2; reopening the same night continues the chain (still verifies).
   - `tests/state.test.ts`: `saveJson` then `loadJson` round-trips; a leftover `.tmp` file does not break `loadJson`; a
     second `acquireLock` while the first is held throws; a lock file with a dead pid (e.g. 999999) is taken over.

Make `paths.ts` accept an override for the repo root and work folder (an optional argument or env vars
`NIGHT_HIRE_RUNS_DIR` / `NIGHT_HIRE_WORK_DIR`) so the tests never touch the real `runs/` folder.

Run `npm test` and keep fixing until it passes. Then run `npx tsc -p . --noEmit` and fix any type errors. Finish only when
both pass.
