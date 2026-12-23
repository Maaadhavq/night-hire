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

Keep it to small functions around one object that holds the night (id, owner, options, targets, deps, event, time left, offered run ids, commits of this round, number of checks).

Tests: `node --import tsx --test tests/shift-tickets.test.ts tests/shift-offline.test.ts tests/shift-pacing.test.ts tests/runner.test.ts`
