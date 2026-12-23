Add fix mode to Night Hire. Rules: no new dependencies, do not run npm (it needs the network here); test with
`node --import tsx --test tests/*.test.ts` and `npx tsc -p . --noEmit`. Do not write outside this folder except the work
folder. Read first: `src/runner.ts`, `src/shift.ts`, `src/guard.ts` (`checkFix`), `src/worker.ts` (`runTirionFix`),
`src/podman.ts`, `src/readme.ts`, `src/diagnose.ts`, `src/log.ts`, `src/state.ts`.

1. `src/fixer.ts`: `tryFix({ nightId, owner, repo, image, result, log })`, called by the shift after a failed check whose
   `fixKind` is `doc` or `code` and `confident` is true. Every step is idempotent and logged:
   - Branch `night-hire/<repo>/<fingerprint>`. If `<workDir>/fixes/<fingerprint>.json` says the PR is already open,
     log `SKIP` and return it (never open a second PR for the same failure).
   - Worktree: fresh clone into `<workDir>/fixes/<fingerprint>/repo` (delete first if present), create the branch.
   - If the branch tip already has a commit with the trailer `Night-Hire-Task: <fingerprint>` (resume after a kill), skip
     the Tirion step.
   - Otherwise call `runTirionFix` with a task written for Tirion: the repo, the failing README step and its command, the
     cause and summary, the last 60 lines of the error, and these rules: "Make the smallest change so a newcomer can set
     up this repo from its README on a clean Linux machine with Python 3.12 to 3.14 (or Node 22). Prefer README or
     requirements changes; never delete a documented step (add an alternative instead), never add `|| true` or `--force`,
     never stub a missing package, never touch tests. Commit with the message `Night Hire: <summary>` and the trailer
     `Night-Hire-Task: <fingerprint>`." Model: `gemini-3.5-flash-lite`; time limit 20 minutes.
   - Guard: `checkFix` with the diff and the README / requirements before and after. A violation: log `GUARD` with the
     rule, mark the fix `needs-you`, delete the branch, stop.
   - Verify: run the README check again on the branch in a brand-new container (same image) with `extractSetupScript`
     + `toShellScript` + `runInContainer`. Still failing: log `VERIFY failed`, allow one more Tirion round with the new error,
     then give up as `needs-you`.
   - Propose: `git push origin <branch>` (git already has credentials), then open the PR with
     `gh pr create --repo <owner>/<repo> --head <branch> --base <default branch> --title "Night Hire: <summary>"
     --body <body>` where the body says what failed for the new hire, what changed, how it was proven (fresh container,
     image, duration), and the Tirion session id. Before creating, `gh pr list --repo ... --head <branch> --json url` and
     reuse an open one. Save `{ url, number, branch, sessionId }` to `<workDir>/fixes/<fingerprint>.json` and add
     `pr` and `fixedBy: "tirion"` to the result file. Log `PR`.
   - SonarQube: read `https://sonarcloud.io/api/qualitygates/project_status?projectKey=Maaadhavq_<repo>&pullRequest=<n>`
     every 60 s for up to 10 minutes and log `GATE` with the status (`OK`, `ERROR` or `NONE` for docs-only changes). An
     `ERROR` gate: log it, comment on the PR that it is not ready, and mark the fix `needs-you`. Never merge.
2. `src/shift.ts`: add `--mode check|fix` (default `fix`); in fix mode call `tryFix` after a failed check; one fix at a time;
   at most 2 fix attempts per repo per night.
3. Tests with fakes (no network, no real git push, no real gh): the guard stops a bad fix; an existing
   `fixes/<fingerprint>.json` with an open PR means no second PR; a commit with the trailer skips the Tirion step on resume.

Run the tests and the type check until both pass. Work in small steps.
