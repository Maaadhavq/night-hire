Build two independent modules for Night Hire: the model setup and the Mentor's rule table. Rules: no new dependencies,
do not run npm (it needs the network here); test with `node --import tsx --test tests/models.test.ts tests/diagnose.test.ts`
and type-check with `npx tsc -p . --noEmit`. Do not write outside this folder. Do not change other source files.

Read the type definitions in `node_modules/@future-agi/omega-core/dist/framework.d.ts` (`chatCompletionsModel`,
`modelRouter`, `echoModel`) and `node_modules/@future-agi/omega-core/dist/models.d.ts` (`createProviderFromModel`) before
writing code. Do not guess their options.

1. `src/models.ts`: `makeModel(env = process.env)` returns an Omega `ModelProvider`:
   - when `env.NIGHT_HIRE_MODEL === "echo"`: `echoModel()` (keyless; used by tests and the replay);
   - otherwise a `modelRouter` whose first route is Gemma 4 on Google (`createProviderFromModel("google:gemma-4-31b-it")`,
     using `GEMINI_API_KEY`) and whose second route is the local Ollama model through `chatCompletionsModel` with base URL
     `http://127.0.0.1:11434/v1` and model `qwen3-8b-16k` (Ollama needs no key; pass a dummy one if the type requires it),
     so a 429 or an outage on Google moves to the local model;
   - `NIGHT_HIRE_MODEL` / `NIGHT_HIRE_FALLBACK_MODEL` may override the two model ids.
   - Also export `describeModels(env)` that returns a short string such as
     `"google:gemma-4-31b-it -> ollama:qwen3-8b-16k"` for the log.

2. `src/diagnose.ts`: `diagnose({ repo, step, stdoutTail, stderrTail, findings })` returns
   `{ cause, fixKind, fingerprint, confident, summary }`:
   - `no-wheel-for-python` (code fix): text such as `Failed to build`, `requires a different Python`,
     `No matching distribution found`, `maturin`, `pg_config executable not found`, `metadata-generation-failed`;
   - `missing-system-library` (doc fix): `fatal error: ` followed by `.h: No such file`, `command 'gcc' failed`,
     `error: command 'x86_64-linux-gnu-gcc'`;
   - `needs-secret` (needs-you): a `KeyError` naming an UPPER_CASE variable, `API key`, `api_key`, `not set`, or a
     finding `needs-secret`;
   - `command-not-found` (doc fix): `command not found`, `: not found`;
   - `module-not-found` (code fix): `ModuleNotFoundError: No module named`, `Cannot find module`;
   - `port-never-opened` (needs-you): the marker text `port never opened`;
   - `network` (infra, never the repo's fault): `Temporary failure in name resolution`, `ReadTimeoutError`,
     `Connection reset`, `ETIMEDOUT`, `ECONNRESET`, `Could not resolve host`;
   - `no-setup-steps` (doc fix) and `windows-only` (doc fix) when those findings are present and nothing else matched;
   - otherwise `unknown` (needs-you) with `confident: false`.
   - `fingerprint`: first 12 hex characters of sha256 of `repo|step|cause|<first matching error line with digits removed>`.
   - `summary`: one plain-words sentence for a person (for example "pydantic-core 2.27.2 has no build for this Python
     version").
   Check the rules in the order above.

3. Tests: `tests/diagnose.test.ts` with one realistic sample per cause (for example a pip log ending in
   `ERROR: Failed to build installable wheels for some pyproject.toml based projects (pydantic-core)`), the same input
   always giving the same fingerprint, and different steps giving different fingerprints; `tests/models.test.ts` checking
   that `NIGHT_HIRE_MODEL=echo` gives a provider and `describeModels` shows both routes by default.

Run the tests and the type check until both pass.
