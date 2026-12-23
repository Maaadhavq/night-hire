A review of the proof step, `src/fix/hires.ts`, found one mistake. The test shows it now.

1. The new hire that tries the project without the fix is not saved, so a restart runs it again. Where `newHires` calls `withoutFix`, wrap the call in `once(job, "<tag> without the fix", …)`: it saves the answer and gives it back after a restart.

Tidy up in the same file:

2. `const tag = tagOf(image);` in `newHires` is not used: take it out.
3. One import from `./job.js`, not two.

Small edits only: everything else in this file is right.

Tests: `node --import tsx --test tests/fix-hires.test.ts`
