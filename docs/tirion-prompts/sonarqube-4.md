SonarQube reads every pull request of this repository. On pull request #5 it found these 3 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/guard.ts` line 206: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `map.set(match[1].toLowerCase(), { raw: trimmed.replace(/\s+#.*$/, ""), op: match[2] ?? "", version: match[3] ?? "" });`
- `src/mentor.ts` line 9: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const clean = line.replace(/^[*\s`]+/, "").replace(/[*\s`]+$/, "");`
- `src/pypi.ts` line 147: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const open = requirements.split("\n").map((l) => /^\s*([A-Za-z0-9][A-Za-z0-9_.-]*)(?:\[[^\]]*\])?\s*(?:>=\s*(\d+(?:\.\d+)*))?\s*(?:[;#].*)?$/.exec(l)).find((m) => m && norm(m[1]) === norm(pkg));`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
