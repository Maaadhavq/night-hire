Fix the three failing tests in `tests/readme.test.ts` and `tests/podman.test.ts`. Rules: no new dependencies, do not
run npm (it needs the network here). Test with `node --import tsx --test tests/readme.test.ts tests/podman.test.ts`, then
`node --import tsx --test tests/*.test.ts` and `npx tsc -p . --noEmit`. Do not write outside this folder. Work in small
steps: run the two test files after every change.

Current failures (exact):
1. `extractSetupScript` returns 0 steps for a README whose setup is in fenced code blocks (test expects 2).
2. "windows README": `steps[0]` is undefined (no steps produced).
3. "podman runInContainer": "Promise resolution is still pending but the event loop has already resolved" (the fake
   process never emits `close`, so the promise never settles).

Rewrite `extractSetupScript` in `src/readme.ts` with this simple line-by-line algorithm (keep its exported name and the
`Step` / `Finding` shapes):
- Split the README on `\n`. Walk the lines, tracking `inFence` and `fenceLang`. A line whose trimmed text starts with
  three backticks toggles the fence; when opening, `fenceLang` is the word after the backticks (lower case, may be empty).
- Inside a fence, keep a line as a command when `fenceLang` is one of `bash`, `sh`, `shell`, `console`, `zsh`, `powershell`,
  `ps1`, `cmd`, `bat` or empty, and the line is not blank and does not start with `#` (after trimming and after stripping
  a leading `$ ` or `> `).
- Skip `git clone ...`; if the next kept command is `cd <something>` with no slash, skip it too.
- Windows lines: `py -m venv X` gives the step `python -m venv X`; `X\Scripts\activate` (with or without `.bat`, or
  `.\X\Scripts\Activate.ps1`) gives `. X/bin/activate`; `py <args>` gives `python <args>`. Each translated step has
  `source: "inferred"`, and the first translation adds one finding `{ kind: "windows-only", ... }`. Other lines are
  steps with `source: "readme"`.
- Number the steps from 1. Background detection and the `needs-secret` / `no-setup-steps` findings stay as they are now
  (fix them if broken).

In `tests/podman.test.ts`, make the fake spawn return an `EventEmitter`-based fake child with `stdout` and `stderr`
emitters and a `kill()` method that emits `close` with code 137; the timeout test must end because `kill()` emits
`close`. In `src/podman.ts`, make sure the promise settles on `close` and on `error`, and that the timeout calls
`child.kill()`.

Finish only when every test passes and the type check passes.
