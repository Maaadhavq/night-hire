Build the first two files of the morning letter: `src/report/words.ts` (small words) and `src/report/night.ts` (what happened tonight, read from disk). The old `src/report.ts` stays as it is for now.
Read `src/state.ts` (`loadJson` throws on a half-written file), `src/runner.ts` (`CheckResult`), and `tests/helpers/night.ts`, which writes such a night to disk. TypeScript's target is ES2022: no `findLast`, no `toSorted`.

## `src/report/words.ts`

- `clock(ms)`: "03:23"; `day(ms)`: "Wed 23 Dec". Times are India Standard Time (UTC+5:30): add 5.5 hours and read the UTC parts.
- `duration(ms)`: "4 s" (under a minute), "2 min" (rounded), "6 h 30 min" (from 60 minutes on).
- `plural(n, word)`: "1 kill", "3 kills". `listed(items)`: "a, b and c".
- `versionName(image)`: `docker.io/library/python:3.14-slim` is "Python 3.14", `...node:22-slim` is "Node 22", anything else stays as it is.
- `versionList(names)`: each once, sorted by number, "Python" only at the first: "Python 3.9, 3.12, 3.14"; "Node 22".
- `sentence(text)`: trimmed, with exactly one full stop at the end; `""` for an empty text.
- `escapeHtml(text)`: `&`, `<`, `>`, `"` and `'` (as `&#039;`).

## `src/report/night.ts`

Types: `FixRecord` (`fingerprint`, `repo`; optional `status`, `title`, `reason`, `gate`, `provenOn: string[]` (images), `pr: { number, url }`, `ticket: { message, rule, file, line? }`), `Check` (`version: string`, `result: CheckResult` that may
also have a `pr`, `fix?: FixRecord`), `Project` (`repo`, `state: "works" | "fixed" | "waiting" | "needs you"`, `checks: Check[]`), `NightEvent` (`ts`, `kind`, `repo: string | null`, `msg`, `data?`), and `Night` (below).

`readNight({ nightId, runsDir, workDir }): Night` reads:

- `<workDir>/results/*.json`: check results, one object or an array per file. Only tonight's count: their `runId` starts with `<nightId>-`.
- `<workDir>/fixes/*.json`: fix records by `fingerprint` (other files there have none), and `tickets-<nightId>.json`: `{ [repo]: <ticket's fingerprint> | "none" }`.
- `<runsDir>/<nightId>/events.jsonl`: one event per line.
- A file that is missing or half written, and a torn last line, are skipped.

and returns:

- `nightId`, `startedAt` (the START event, else the first event, else now), `endedAt` (the last END event, else the last event), `running` (there is no END event)
- `firstDays`: how many checks there were tonight, every one a new hire's first day; `slowest: { repo, ms } | null`, by `durationMs`
- `projects`, sorted by name. For each repo and image only the latest check counts (`finishedAt`; missing is the oldest); `checks` are sorted by version. A check's `fix` is the record with its `fingerprint`.
- `tickets`: the records of tonight's tickets. `secrets: { repo, places }[]`: from TICKET events with `data.secrets` (`[{ file, line }]`), places as "app/config.py line 30"; the latest event per repo.
- `kills` (the times of the CHAOS events), `restarts` (RESTART events that begin with "picked up"), `resumed` (the RESUME events), `events` (all)
- `tirionSessions` (FIX events that begin with "Tirion is fixing" or "Tirion gets another try"), `mentorAnswers` (STEP events that contain "Mentor:")

Also export, because the letter asks the same questions:

- `pullRequestOf(check)`: the fix's `pr`, else the result's.
- `isFixed(check)`: it has a pull request, and the fix's status is not `needs-you`.
- `isWaiting(check)`: nothing for a person to do, the crew tries again: the fix's status is `waiting`, or the cause is `network` or `crew-error`.

A project's state: no failed check (status other than `pass`): `works`, but `needs you` when a check has the finding `no-setup-steps`. All failed ones fixed: `fixed`. The rest all waiting: `waiting`. Else `needs you`.

Tests: `node --import tsx --test tests/report-night.test.ts`
