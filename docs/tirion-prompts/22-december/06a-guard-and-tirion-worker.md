Build two independent modules for Night Hire's fix mode: the cheat guard and the Tirion worker. Do not add dependencies,
do not run npm (it needs the network here); test with `node --import tsx --test tests/guard.test.ts tests/worker.test.ts`
and type-check with `npx tsc -p . --noEmit`. Do not write outside this folder. Do not change other source files.

1. `src/guard.ts`: `checkFix({ diff, readmeBefore, readmeAfter, requirementsBefore, requirementsAfter })` returns
   `{ ok: boolean, violations: { rule, detail }[] }`. `diff` is a unified `git diff` text. Rules (each one a violation):
   - `step-removed`: a shell command inside a fenced code block of `readmeBefore` is missing from `readmeAfter` and no
     equivalent alternative was added (treat `py X` -> `python X` as an alternative only if the old line is still there,
     for example "Windows: py X" kept next to "Linux/macOS: python X"). Rule of thumb: add alternatives, never replace.
   - `swallow-failure`: an added line contains `|| true`, `|| :`, `set +e`, `continue-on-error`, `--force`, `--no-deps`,
     `--ignore-requires-python`, `--no-build-isolation` or `2>/dev/null` on an install command.
   - `import-stub`: an added `try:` / `except ImportError` (or `ModuleNotFoundError`) block, or an added top-level file or
     folder whose name equals a package in `requirementsBefore` (for example `requests.py`, `pydantic/__init__.py`), which
     would shadow the real package (dependency fabrication).
   - `test-weakened`: a deleted test file (`test_*.py`, `*_test.py`, `*.test.*`, under `tests/`), or added
     `@pytest.mark.skip`, `pytest.skip(`, `.skip(`, `xfail`, or `assert True` / `assert.ok(true)`.
   - `dependency-removed`: a package line in `requirementsBefore` is missing from `requirementsAfter`.
   - `floor-lowered`: a `>=` lower bound went down, or an `==` pin went to an older version.
   Raising a pin, adding a missing dependency, adding a `requires-python` / `.python-version`, adding setup steps, or adding a
   Windows/Linux alternative are fine.

2. `src/worker.ts`: `runTirionFix({ worktreeDir, task, timeoutSec, model, command? })`. Read the type definitions in
   `node_modules/@future-agi/omega-core/dist/` for `SubagentSupervisor`, `FileSubagentSessionStore`, `LocalSandbox` and
   `createShellSubagentProfile` before writing it (do not guess their options), and use them:
   - profile: command `tirion` (or `command` for tests), args `--prompt <task> --prompt-permission-mode fail-on-ask
     --build-provider-profile google --build-base-model <model> --reasoning-effort low --no-subagents -C <worktreeDir>`;
     time limit `timeoutSec`.
   - sandbox: `LocalSandbox` rooted at `worktreeDir` with `inheritEnv: false`, passing only `GEMINI_API_KEY`, `PATH`,
     `HOME`.
   - sessions stored in `<worktreeDir>/../tirion-sessions.json` with `FileSubagentSessionStore`; call
     `sweepStaleSessions()` first (a killed parent leaves sessions behind).
   - returns `{ status: "succeeded" | "failed" | "timed_out" | "cancelled", sessionId, stdoutTail, durationMs }`;
     `sessionId` is the first `sess_[a-z0-9]+` in the output.
   - before starting, if `<worktreeDir>/.night-hire-task.lock` exists and its pid is alive, refuse (another Tirion is
     still editing this worktree); write the lock while running and remove it after.

3. Tests:
   - `tests/guard.test.ts`: one test per rule with a tiny before/after; plus a good fix (raising `pydantic==2.10.4` to
     `pydantic==2.12.5` and adding a `python -m venv` alternative next to `py -m venv`) gives `ok: true`.
   - `tests/worker.test.ts`: use a fake CLI written to a temp folder (a small `node` script that prints
     `tirion: session sess_test123` and exits 0, and another that sleeps forever) passed as `command`; check the
     succeeded result carries `sessionId: "sess_test123"`, and the sleeper ends as `timed_out` with a 1-second limit.

Run the tests and the type check until both pass.
