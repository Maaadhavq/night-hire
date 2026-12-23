SonarQube reads every pull request of this repository. On pull request #5 it found these 6 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/facts.ts` line 76: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `if (name === "psycopg" && /^\s*psycopg2/im.test(f.requirements)) {`
- `src/facts.ts` line 82: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const lib = /([\w.+-]+\.so(?:\.\d+)*): cannot open shared object file/.exec(f.output)?.[1] ?? /fatal error: (\S+?\.h): No such file/.exec(f.output)?.[1];`
- `src/fix/change.ts` line 4: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const clean = line.replace(/^[+-]\s*/, "").replace(/#.*$/, "").trim();`
- `src/fix/change.ts` line 66: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const addedClean = addLine.replace(/#.*$/, "").trim();`
- `src/fix/change.ts` line 72: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const remClean = remLine.replace(/#.*$/, "").trim();`
- `src/fix/sonarqube.ts` line 75: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const match = effort.match(/(?:(\d+)h)?(?:(\d+)min)?/);`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
