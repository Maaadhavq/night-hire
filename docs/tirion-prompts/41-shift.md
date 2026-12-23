Write `src/shift.ts` again: the Shift Lead. It checks every project on every version once, then keeps watch until the shift ends. Killed at any moment and started again, it goes on with the same night.
Build it on `src/shift/night.ts` and re-export from there what others import from here: `currentShift`, `gitRemoteHead`, `lastResult`, `loadTargets`, `repoLabel`, `shiftStatePath` and the type `Target`.

## `runShift(opts: ShiftOptions): Promise<{ nightId: string; checks: number }>`

Options, all optional but `hours`: `owner` ("Maaadhavq"), `mode` ("check" or "fix", default "fix"), `targets` (else `loadTargets()`), `deps: Partial<ToolDeps>`, `images(lang)` (else `pickImages`), `sweep()` (else `sweepContainers()`),
`remoteHead(owner, repo)` (else `gitRemoteHead`), `online()` (else `internet`), `recheckHours` (2), `networkRetryMinutes` (20), `watchMinutes` (10), `offlineMinutes` (1), `rounds` (no limit), `say(kind, repo, step, msg)` (hears every event too),
and the two hooks of fix mode, `onFailure` and `onPass`: `(r: CheckResult, ctx: { nightId; event; owner }) => Promise<void>`.

1. Take the lock `<workDir>/shift.lock` (`acquireLock` throws when another shift is alive), with a heartbeat every 30 seconds. Release it at the end, also after an error.
2. `currentShift(hours)`, open the night log, remove old containers (`sweep`).
3. Log `START`, `started <nightId>: <n> repos, mode <mode>, ends <istClock>, models <describeModels()>`; for a shift that goes on, `RESTART` with `picked up` instead of `started`.
4. Go on with the round in `<workDir>/round.json` (`{ nightId, round }`) if it is this night's, else with round 1. Save the round when it begins.
5. After each round, first tickets (below), then wait for the next one, until the time is over or `rounds` are done. At the end log `END`, `shift <nightId> ended after <checks> checks in this run`, and return.

**A round** goes breadth-first, newest version first: every repo on its newest image, then every repo on the next older one (`images` lists the oldest first; a node project has one). Stop starting checks when the time is over.

**One repo on one version.** The run id is `<nightId>-<repoLabel>-<tag>`, from round 2 on with `-c<round>`.
- Its result file exists already (a restart): don't check again, but offer a failure to the Fixer, because its fix may have been cut off.
- It was checked before tonight (`lastResult`): ask `recheck`. The project's latest commit is looked up at most once per repo and round. Not due: remember when it is.
- Wait for the internet. Then log `RECHECK` with the reason, if it is one, and check.

**Waiting for the internet.** Without it every check fails for the wrong reason. A repo that begins with `file://` needs none: don't ask. Else ask `online()` before the check. When it is gone, log once `WAIT`, `no internet: no checks until it is back`, ask again every
`offlineMinutes`, and when it is there log `WAIT`, `the internet is back after <n> min`. When the shift's time is over meanwhile, start no check.

**A check** is `runRepoCheck({ nightId, owner, repo, image, runId }, deps)` with `deps = { event, mentor: askMentor, ...opts.deps }`. A check with status `error` is counted in `<workDir>/errors/<runId>.json` (`{ n }`); from the second time on its result is saved as it is, with
the summary `gave up after <n> errors: <summary>`, so the night never loops on it. An exception is logged as `ERROR`, `check <runId> crashed: <message>`, and the night goes on.

**The hooks** run only in fix mode. `onFailure` gets every failed check once per process. After a round `onPass` gets, for each repo whose last results passed on every version, the one of its newest version. A hook that throws is logged as `ERROR`,
`fix for <runId> crashed: <message>` or `first ticket for <runId> crashed: <message>`, and the night goes on. Messages are cut at 300 characters.

**Waiting between rounds:** until the next recheck is due, at least 1 second, at most `watchMinutes` or the rest of the shift. Log `WAIT`,
`round <n> done (<checks this round> checks this round, <checks> since this process started); watching <n> repos for new commits; next look at <istClock>`.

## Its functions, in this order

No function is longer than about 25 lines. A `Night` object goes through all of them: `id`, `owner`, `opts`, `targets`, `deps`, `event`, `timeLeft()` (milliseconds until the shift's own `endsAt`), `offered` (run ids that `onFailure` already got), `heads` (commits of this round, by repo), `checks`.

1. `safely(n, hook, r, what)`: only in fix mode, and only when there is a hook: call it with `r` and `{ nightId, event, owner }`; log an error as above. `what` is "fix" or "first ticket".
2. `offer(n, r)`: for a failed result whose run id is not in `offered` yet: note it there, then `safely` with `onFailure`.
3. `waitForInternet(n, target)`: returns when it is there, or when the time is over.
4. `check(n, target, image, runId)`: one check, its errors counted; then `offer`.
5. `visit(n, target, image, round)`: one repo on one version. Returns 0 when it was checked, else the time it is due next (`Number.POSITIVE_INFINITY` when its result is there already).
6. `oneRound(n, round)`: saves the round, empties `heads`, then visits level by level: level 0 is the newest image of every repo, level 1 the next older image of every repo that has one. Returns how many checks ran and the earliest time something is due.
7. `firstTickets(n)`: for each repo, `lastResult` for each of its images; when all of them passed, `safely` with `onPass` and the result of the newest image.
8. `keepWatch(n, firstRound)`: a round, first tickets, the wait, the next round. After the last of `rounds`, or when the time is over, it returns without waiting.
9. `runShift(opts)`: lock and heartbeat, shift, log, sweep, `START` or `RESTART`, `keepWatch`, `END`.

- `event` writes to the night log first, then calls `say`: `say` only listens, it never replaces the log.
- The shift ends at the `endsAt` that `currentShift` returns, not `hours` from now: a night that goes on after a kill keeps its end.
- `acquireLock(path)` returns `{ heartbeat(), release() }`. `askMentor` comes from `./tools.js`.

Tests: `node --import tsx --test tests/shift-tickets.test.ts tests/shift-offline.test.ts tests/shift-pacing.test.ts tests/runner.test.ts`
