SonarQube reads every pull request of this repository. On pull request #5 it found these 4 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/readme/blocks.ts` line 52: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const openMatch = /^\s*(~{3,}|`{3,})(.*)$/.exec(line);`
- `src/readme/blocks.ts` line 76: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmedLine);`
- `src/readme/blocks.ts` line 242: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const numRegex = /^\s*\d+[\.\)]\s+(.*)$/;`
- `src/readme/blocks.ts` line 269: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const regex = /\b(?:copy|rename|duplicate)\b[^.!?\n]*?(`?[A-Za-z0-9._-]+(?:example|sample|template|env)[A-Za-z0-9._-]*`?)[^.!?\n]*?\b(?:to|as)\s+(`?[A-Za-z0-9._-]+`?)/gi;`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
