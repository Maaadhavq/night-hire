Build `src/shift/night.ts`: what the Shift Lead knows about a night. The next task builds the shift itself on top of it.
Read `src/runner.ts` (`CheckResult`), `src/paths.ts` and `src/state.ts`.

## Exports

- Types `Target` (`repo: string`, `lang: Lang` from `src/tools.ts`, `notes?: string`) and `Shift` (`nightId`, `startedAt`, `endsAt`: strings; `resumed: boolean`).
- `shiftStatePath()`: `<workDir>/shift.json`.
- `tagOf(image)`: the version in an image's name: `docker.io/library/python:3.14-slim` is "3.14", `...node:22-slim` is "22".
- `repoLabel(repo)`: the last part of a repo's name or path: "me/app", "app", "file:///tmp/x/app" and, on Windows, "file://C:\x\app" are all "app".
- `istClock(ms)`: "05:30 IST" (UTC plus 5.5 hours).
- `loadTargets(): Target[]`: the `targets` of the JSON file in `NIGHT_HIRE_TARGETS_FILE`, else of `<repoRoot>/config/targets.json`.
- `currentShift(hours): Shift`: the saved shift with `resumed: true` while its `endsAt` is still ahead; else a new one (`newNightId(now)`, ends `hours` from now), saved without `resumed`, returned with `resumed: false`.
- `gitRemoteHead(owner, repo): string | null`: the commit from `git ls-remote https://github.com/<owner>/<repo> HEAD` (`GIT` from `src/bins.ts`, 30 seconds at most), or null.
- `internet(): Promise<boolean>`: true as soon as `https://github.com` or `https://pypi.org/simple/pip/` answers a HEAD request within 8 seconds. Any answer counts, even an error page.
- `lastResult(nightId, repo, tag): CheckResult | null`: the result with the latest `finishedAt` in `<workDir>/results/`. Its files are named `<nightId>-<repo>-<tag>.json` and, from round 2 on, `<nightId>-<repo>-<tag>-c<round>.json`.
  Another repo or version that begins with the same letters must not match. Null without a folder or a match.
- `recheck(last, head, now, { recheckMs, hiccupMs }): { why: string | null; due: number }`: is a repo that was checked before checked again now, and why? In this order:
  1. `head` is known and does not begin with `last.commit` (a short hash, may be missing): `new commit <head, 7 characters> on the default branch (last checked <commit>): checking again on <tag>`, due now.
  2. It is due `recheckMs` after `last.finishedAt`; after a network hiccup (`cause` "network") or a crashed check (`status` "error") already `hiccupMs` after it, if that is sooner. Not due yet: `why` is null, and `due` says when.
  3. After a hiccup: `the check on <tag> <n> min ago hit a network hiccup: trying again`. Else `last checked <n> min ago on <tag>: checking again (base images and package indexes change overnight)`. Minutes are rounded.

Tests: `node --import tsx --test tests/shift-recheck.test.ts`
