SonarQube reads the main branch too. After pull request #5 it still shows these 4 problems there, in lines of the first version.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/guard.ts` line 213: Prefer `Number.parseInt` over `parseInt`. (S7773)
  `const parts1 = v1.split(".").map(p => parseInt(p, 10) || 0);`
- `src/guard.ts` line 214: Prefer `Number.parseInt` over `parseInt`. (S7773)
  `const parts2 = v2.split(".").map(p => parseInt(p, 10) || 0);`
- `src/worker.ts` line 41: Prefer `Number.parseInt` over `parseInt`. (S7773)
  `const pid = parseInt(lockContent.trim(), 10);`
- `src/worker.ts` line 42: Prefer `Number.isNaN` over `isNaN`. (S7773)
  `if (!isNaN(pid)) {`

Tests: `node --import tsx --test tests/*.test.ts`
