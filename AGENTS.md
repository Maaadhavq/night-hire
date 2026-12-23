# Night Hire: rules for coding agents

Night Hire is a night crew for a team's repositories. A brand-new "new hire" follows each README in a clean container.
When that fails, Tirion fixes the project on a branch, new hires prove the fix, and SonarQube has the last word.
Omega (`@future-agi/omega-core`) runs every check and every fix as a workflow with checkpoints, so a killed crew goes on
where it stopped.

## How we work

- Claude Code writes the task files (`docs/tirion-prompts/`) and the tests. You, Tirion, write the product code in `src/`
  and `bin/`. The person who owns the project reviews and merges.
- A task names the files you create or change. Touch no other file. Never edit, skip or weaken a test. If a test and the
  task disagree, follow the test.
- Write the code yourself from the task. Do not look for an older version in the git history.
- A test shows examples. Names, numbers, times and fingerprints from a test never belong in the code: every value comes
  from the arguments or the files, so that it is right for any repository and any night.
- Dependencies are installed. Never run npm install and never use the network.
- Check your work with `npx tsc -p . --noEmit` and the test command in the task. Fix what fails, and stop when both pass.
  The build script then runs all tests and tells you if another one fails. Do not commit: the build script does.

## Code

- TypeScript as ES modules: `import x from "node:fs"` for Node's own modules, `import { y } from "./file.js"` (with `.js`)
  for ours. Double quotes, two spaces, semicolons, no default exports.
- SonarQube checks every pull request, and it must find nothing new:
  - small functions (cognitive complexity 15 at most), no nested ternaries, no unused imports or variables;
  - `Number.parseInt(x, 10)`, `Number.isNaN`, `replaceAll` for plain strings, optional chaining;
  - no regular expression with two repeats next to each other that can match the same text (`\s*.*`, `(.+)+`);
  - an empty `catch` holds a comment that says why nothing is done.
- Programs are started by their full path from `src/bins.ts` (`GIT`, `GH`), never through a shell string.
- State files are written with `saveJson` from `src/state.ts` (temp file, then rename) and read with `loadJson(path, fallback)`.
- Every step may be cut off by `kill -9` and run again: check what is already done before doing it.
- Never print or store a key or token.
- A comment says why, in plain words, in one or two lines. Each file starts with one comment that says what it is for.
