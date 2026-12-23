A review of the proof step, `src/fix/hires.ts`, found one mistake. The test shows it now.

1. `withoutFix`: the new hire at `baseSha` is not saved, so a restart runs it again. Put the run and its log line inside `once(job, "<tag> without the fix", …)`, which returns what the rest of the function needs.

Tidy up in the same file:

2. `const tag = tagOf(image);` in `newHires` is not used: take it out.
3. One import from `./job.js`, not two.
4. The nested `? … : …` for `opening` becomes a small function of its own.

Small edits only: everything else in this file is right.

Tests: `node --import tsx --test tests/fix-hires.test.ts`
