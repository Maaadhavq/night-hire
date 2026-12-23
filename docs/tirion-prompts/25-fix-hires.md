Build `src/fix/hires.ts`: the proof. Brand-new new hires follow the README on the fixed branch, first on the version that failed, then on the others.
Read `src/fix/types.ts`, `src/fix/job.ts`, `src/fix/handover.ts`, `src/fix/task.ts`, `lookUp` in `src/fix/tirion.ts`, `src/podman.ts` (`outcome`, `pickImages`, `RunResult`), `src/tools.ts` (`ATTEMPT_SEC`,
`attemptWords`, `langOf`, `planScript`), `src/diagnose.ts` (`diagnose`, `Diagnosis`), `lastResult` in `src/shift.ts`, and the test.

Exports:

- `networkHiccup(repo: string, run: RunResult): boolean`: the Mentor's rules call this output a network problem: `diagnose({ repo, step: String(run.lastStep), stdoutTail, stderrTail, errors, timedOut })`
  has the cause `network`. `timedOut` is true for `run.timedOut` or exit code 124.
- `newHires(job): Promise<Answer>`.

**One new hire** on a commit and an image: clone the job's clone into `<job.base>/verify` (delete an old one first; `git clone -q <job.dir> <copy>`, then `git -C <copy> checkout -q --detach <sha>`), and call
`job.ops.run({ image, runId, repoDir: copy, script: planScript(plan), timeoutSec: ATTEMPT_SEC, database })` with the plan and the database at that commit. The run id holds `verify`, the fp, the short sha and the
image's tag (`3.14`), and is different for a second try. A run that fails with a network hiccup is tried once more after a minute (`job.ops.sleep(60_000)`; log `VERIFY`,
`the new hire on python:3.14-slim hit a network hiccup; trying once more in a minute`). If that is a hiccup again: log `VERIFY`, `the network is too slow to check fix <fp> now; it is tried again with this repo's
next check` and throw a `Pause`.

**`newHires`**, at HEAD, for the failure's image and then every other image of `pickImages(langOf(image))`:

1. Run a new hire inside `once(job, "new hire on <tag> at <short sha>", …)`, so a version that is already proven is never run again after a restart. Inside it log `VERIFY`,
   `second new hire on python:3.14-slim: <attemptWords(run)> in <seconds> s`.
2. It got through (`outcome(run).ok`): remember the image, and the proof line `` - `python:3.14-slim`: <attemptWords(run)>, in <seconds> s ``. Remember the duration of the first success.
3. It failed on the failure's own image: see "still stuck". Return that answer.
4. It failed on another image: would it have failed without the fix too? Look at tonight's own check (`lastResult(nightId, repo, tag)`): it counts when it has a `commit` that `baseSha` starts with, is not an
   `error` and its cause is not `network`; it passed, or it stopped at `failedStep`. Otherwise run a new hire at `baseSha`, inside `once` as `<tag> without the fix`, and log `VERIFY`,
   `without the fix, a new hire on python:3.12-slim: <attemptWords>`.
   - It passed without the fix, or it got further (fewer steps left; steps left = steps in the plan at that commit minus the step it stopped at): the fix broke it. `tryAgain` without progress, with feedback that
     starts "Your change fixed python:3.14-slim but broke python:3.12-slim, which got further before. Find a change that works on both."
   - Otherwise the fix is not to blame: log `VERIFY`, `python:3.12-slim also stops there without the fix, so the fix isn't to blame: <the diagnosis' summary>`, and add the proof line
     `` - `python:3.12-slim`: still stops at step 2, as it does without this change. <summary> ``.
5. After all images: `state.proven = { sha, proofs, provenOn, ms }`, save, answer `go`.

**Still stuck** on the failure's own image:

- `left` = steps in the plan at HEAD minus `run.lastStep`; the problem is `<cause>|<summary>` of the diagnosis. There was progress when `left` is smaller than `state.left`, or equal with a problem that is not in
  `state.seen`. A step that runs again after a kill must come to the same verdict: when `state.redos` already has this commit, take its `progress` and its `feedback`.
- Progress, but the next problem is one only a person can solve (`fixKind` is `needs-you` and `confident`): log `FIX`, `the fix for <fp> works, but the next problem needs you: <summary>`, and hand over with the
  reason `the next problem needs a person`.
- Else update `state.left` (the smaller one) and `state.seen`, and `tryAgain` with `by: "new hires"`, the progress, and feedback that starts:
  - a ticket: "Your change broke the setup: before it, a brand-new new hire got all the way through. Solve the problem without breaking that."
  - progress: "Your change worked for the first problem: keep it. Another brand-new new hire got past it and hit the next problem. Fix that one too."
  - no progress: "Another brand-new new hire tried your change and it did not help. Try a different fix."

**Feedback** is paragraphs (empty ones left out): the start; "They stopped at setup step 2, `uvicorn app:app`. Diagnosis: <cause>. <summary>"; the `ADVICE` for the cause; the facts from `lookUp` as "Facts, checked
just now: …. Use them."; `run.errors` under "The errors in their output, most frequent first:"; the last 900 characters of stdout and of stderr under "The end of their output:"; the first 1800 characters of
`wholeDiff(job)` under "Your change so far, already in the files:".

Keep functions small (one new hire; without the fix; still stuck; feedback; one version).

Tests: `node --import tsx --test tests/fix-hires.test.ts`
