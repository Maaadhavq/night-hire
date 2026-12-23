SonarQube reads every pull request of this repository. On pull request #5 it found this problem.

Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.

- `src/cli.ts` line 229: Promises must be awaited, end with a call to .catch, end with a call to .then with a rejection handler or be explicitly marked as ignored with the `void` operator. (S9383)
  `main();`

Tests: `node --import tsx --test tests/*.test.ts`
