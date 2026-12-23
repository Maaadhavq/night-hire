SonarQube reads every pull request of this repository. On pull request #5 it found these 10 problems.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/diagnose.ts` line 102: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const m = /([A-Za-z0-9_.-]+\.so(?:\.\d+)*)/.exec(prefix) || /([A-Za-z0-9_.-]+):/.exec(prefix);`
- `src/diagnose.ts` line 133: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const m = /([^\s:]+)$/.exec(prefix);`
- `src/diagnose.ts` line 233: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const cleaned = rawLine.replace(/^[=\s]+|[=\s]+$/g, "").trim();`
- `src/diagnose.ts` line 237: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `/\d+\s+(?:failed|errors)/.test(lower)`
- `src/diagnose.ts` line 239: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const summaryClean = cleaned.replace(/\s+in\s+\d+(?:\.\d+)?s(?:\s*\(.*?\))?$/, "");`
- `src/diagnose.ts` line 243: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const summaryClean = cleaned.replace(/\s+in\s+\d+(?:\.\d+)?s(?:\s*\(.*?\))?$/, "");`
- `src/diagnose.ts` line 344: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `return resolvedErrorLine.replace(/\s*\(\d+\s+times\)\s*$/, "").replace(/\d/g, "");`
- `src/diagnose.ts` line 358: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `return oldLine.replace(/\s*\(\d+\s+times\)\s*$/, "").replace(/\d/g, "");`
- `src/diagnose.ts` line 362: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `return ruleLine.replace(/\s*\(\d+\s+times\)\s*$/, "").replace(/\d/g, "");`
- `src/diagnose.ts` line 380: Simplify this regular expression to reduce its runtime, as it has super-linear performance due to backtracking. (S8786)
  `const cleanErr = errLine.replace(/\s*\(\d+\s+times\)\s*$/, "");`

A pattern is slow on long lines when two parts next to each other can match the same characters (`\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.

Tests: `node --import tsx --test tests/*.test.ts`
