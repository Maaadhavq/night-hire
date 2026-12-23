Fix build piece 2 (container runner and README reader). Rules for this run: do not add any dependency, do not run
`npm install` or `npm test` (npm needs the network here); run tests with
`node --import tsx --test tests/*.test.ts` and type-check with `npx tsc -p . --noEmit`. Do not write outside this folder.

1. `package.json`: remove `@jest/globals`. This project uses only `node:test` and `node:assert/strict`.
2. Rewrite `tests/podman.test.ts` and `tests/readme.test.ts` with `import test from "node:test"` and
   `import assert from "node:assert/strict"`, and cover all of these (one `test(...)` each):
   - `extractSetupScript`: fenced `bash` blocks become steps in order; a leading `$ ` prompt is stripped; comment lines
     are skipped; `git clone ...` and `cd <repo>` right after it are skipped.
   - A Windows README (`py -m venv venv`, `venv\Scripts\activate`, `py app.py`) gives a `windows-only` finding and the
     translated steps `python -m venv venv`, `. venv/bin/activate`, `python app.py`, each with `source: "inferred"`.
   - A README with no commands gives a `no-setup-steps` finding and an inferred `pip install -r requirements.txt` step
     when `requirements.txt` is mentioned.
   - `uvicorn main:app` becomes a step with `background: true` and `readyCheck.port === 8000`.
   - A placeholder such as `<your-api-key>` gives a `needs-secret` finding.
   - `toShellScript(steps)` starts with `set -e` and contains `echo "::step 1::"` before the first command.
   - `failedStep("::step 1::\nok\n::step 2::\nboom")` returns 2.
   - `runInContainer` with a fake spawn: the argument array contains `run`, `--rm`, `--pull=never`,
     `--label`, `night-hire.run=<runId>`, the image, and `bash -lc <script>` as separate elements; a fake process that never
     exits is reported as `timedOut: true` after a short timeout (use 50 ms in the test).
3. If `src/readme.ts` or `src/podman.ts` do not behave as above, fix them (keep their exported names).

Finish only when all tests pass and the type check passes.
