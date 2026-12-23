Claude Code reviewed your parts 20 and 31 and found three things that the tests had not caught. They do now.

1. `src/fix/models.ts`, `dailyQuotaUsedUp`: it looks for the text "14h", which is only the example in the test. Any wait in hours means the quota of the day: "retry in 9h3m", "retry in 23h12m", "retry in 1h". Look for "retry in", a number and "h".
2. `src/fix/change.ts`, `describeChange`: a file that was deleted is left out of "change app.py, old.py", because its diff says `+++ /dev/null`. Its name is in the line `--- a/old.py`.
3. `src/readme/blocks.ts`, `codeLines`: when the introduction of a block says "Or with Poetry:", every line of the block is an alternative. Yours stops being one after an empty line or a comment.

Change only what these three need.

Tests: `node --import tsx --test tests/fix-models.test.ts tests/fix-change.test.ts tests/readme-blocks.test.ts`
