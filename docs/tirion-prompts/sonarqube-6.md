SonarQube reads every pull request of this repository. On pull request #5 it found these 5 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/report/page.ts` line 96: Prefer `Number.isNaN` over `isNaN`. (S7773)
  `if (isNaN(ts) || ts < start || ts > end) continue;`
- `src/report/page.ts` line 114: Prefer `Number.isNaN` over `isNaN`. (S7773)
  `if (isNaN(ts) || ts < start || ts > end) continue;`
- `src/report/page.ts` line 126: Prefer `Number.isNaN` over `isNaN`. (S7773)
  `if (isNaN(ts) || ts < start || ts > end) continue;`
- `src/report/story.ts` line 46: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `t = t.replace(/[.]+$/, "");`
- `src/report/story.ts` line 137: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `why = summary ? summary.replace(/[.]+$/, "") : cause;`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
