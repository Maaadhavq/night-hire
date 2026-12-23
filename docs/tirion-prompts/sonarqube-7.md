SonarQube reads every pull request of this repository. On pull request #5 it found these 4 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/report/words.ts` line 68: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const m = /^([A-Za-z]+)\s+(.+)$/.exec(u);`
- `src/report/words.ts` line 84: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const clean = t.replace(/[.]+$/, "");`
- `src/shift/night.ts` line 29: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `return image.split(":").pop()?.replace(/-.*$/, "") || image;`
- `src/shift/night.ts` line 33: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const normalized = repo.replace(/\\/g, "/").replace(/\/+$/, "");`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
