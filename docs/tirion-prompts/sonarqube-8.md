SonarQube reads every pull request of this repository. On pull request #5 it found these 2 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/diagnose.ts` line 380: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const cleanErr = errLine.replace(/\s*\(\d+\s+times\)\s*$/, "");`
- `src/report/page.ts` line 126: Prefer `Number.isNaN` over `isNaN`. (S7773)
  `if (isNaN(ts) || ts < start || ts > end) continue;`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

The review adds: `await main().catch(console.error)` at the end of `src/cli.ts` prints an unexpected error, but then ends with exit code 0. `await main()` alone satisfies the rule and keeps the exit code.

Tests: `node --import tsx --test tests/*.test.ts`
