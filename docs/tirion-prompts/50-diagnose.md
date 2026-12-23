Write `src/diagnose.ts` again: the Mentor's rule table. It says why a setup failed, from the output only. SonarQube found slow regular expressions in the old one: a log with one very long line took over a second. This one looks at
the output line by line. It first asks with `includes` for the fixed words of a rule, and only then cuts out the name `x` with a small expression, or by splitting the text before the words. An expression that begins with a repeat, such as `/([\w.-]+): command not found/`, tries every start of a long line: avoid it.

## Exports

- `interface Diagnosis { cause: string; fixKind: string; fingerprint: string; confident: boolean; summary: string }`. `fixKind` says who can fix it: `doc` or `code` (Tirion), `needs-you` (a person), `infra` (nobody: it isn't the project's fault).
- `diagnose({ repo, step, stdoutTail, stderrTail, errors = "", timedOut = false }): Diagnosis`. Callers may also pass `findings?: string[]`; it is ignored. `errors` are the error lines of the whole output, most frequent first; one may end in ` (45 times)`.
- `noInstructions(repo, hasReadme): Diagnosis`: `no-setup-steps`, `doc`, confident; "The README never says how to install or run the project." or "The project has no README, so a newcomer has to guess how to run it."; fingerprint of repo, step "0", this cause and an empty text.

## The rules, in this order; the first that finds something wins

`x` is what a rule found; summaries put it in backticks where shown. "Any case" means upper or lower case doesn't matter.

| Cause, fix kind | The text has | Summary |
| --- | --- | --- |
| `unreadable-command`, infra | `syntax error near unexpected token`, `syntax error: unexpected`, `unexpected EOF while looking for` | The crew misread one of the README's commands: our reader's mistake, not the repo's. |
| `no-wheel-for-python`, code | any case: `Failed to build`, `requires a different Python`, `No matching distribution found`, `maturin`, `pg_config executable not found`, `metadata-generation-failed` | A pinned version of pydantic-core has no ready-made build for this Python. (the package from `failingPackage(text)` in `src/pypi.ts`; without one: "A pinned package has …") |
| `missing-system-library`, doc | any case: `libgomp.so.1: cannot open shared object file` (x: the file), `fatal error: header.h: No such file` (x: the file), `command 'gcc' failed` (also `'x86_64-linux-gnu-gcc'`) | Setup needs the system library `x`, which a clean machine doesn't have. For the compiler: Setup compiles code, and a clean machine has no compiler. |
| `command-not-found`, doc | `failed to run command 'x'` (straight or curly quotes), `x: command not found`, `sh: 1: x: not found` (but not `404 page: not found`) | x without a slash: The README uses `x`, which a clean machine doesn't have, and never says to install it. With one: The README runs `x`, but no earlier step creates it on a clean machine. |
| `module-not-found`, code | `No module named 'x'` (quotes optional), `Cannot find module 'x'` | The code imports `x`, which the project's requirements don't install. |
| `needs-database`, needs-you | `connection to server at … failed`, `could not connect to server`, `Can't connect to MySQL`, `ECONNREFUSED` with port 5432, 3306, 6379 or 27017, `psycopg.OperationalError` or `psycopg2.…`, `redis.exceptions.ConnectionError`, `ServerSelectionTimeoutError` | The app needs a database the README doesn't say how to set up. |
| `needs-secret`, needs-you | in one line: `KeyError: 'NAME_IN_CAPITALS'`; a name in capitals that ends in `_KEY`, `_TOKEN`, `_SECRET` or `PASSWORD`, then "not set", "missing", "required", "is empty" or "must be"; "API key" (any case, also `api_key`) then "not set", "missing", "required", "must be", "not found" or "invalid"; one of the words missing, no, set, provide (or with a capital) shortly before "API key"; "environment variable" (or with a capital E) then "not set", "missing" or "required"; `validation errors for Settings` (or a class name that ends in Settings) | The app needs a key or a setting the README doesn't explain. |
| `tests-fail`, code | pytest's last line (`35 failed, 158 passed, 21 errors in 60.33s`, also between `=` signs; it begins with a number of failed or errors), Jest's `Tests:       2 failed, 5 passed`, `npm ERR! Test failed` or `npm error Test failed` | Setup works, but the README's own test command fails on a clean machine (35 failed, 158 passed, 21 errors). |
| `port-never-opened`, needs-you | any case: `never started listening`, `port never opened` | The run command starts, but the app never opens a port. |

Every rule that matches is confident. **Network words** (any case): Temporary failure in name resolution, NameResolutionError, NewConnectionError, ReadTimeoutError, ConnectTimeoutError, IncompleteRead, Connection reset, Connection timed out, Network is unreachable, ETIMEDOUT, ECONNRESET,
EAI_AGAIN, Could not resolve host, error sending request for url.

## The answer for a text (stdout, a line break, stderr)

1. Network words and `from versions: none` together: `network`, infra, "The connection dropped during the installs." (pip then also says "No matching distribution found", but the package is fine).
2. The rules.
3. Network words: `network`, infra, "The connection dropped or timed out."
4. The last line of stdout: `Preparing metadata` or `Building wheel for` that ends in `still running...`: `no-wheel-for-python`, code, "No ready-made build for this Python: pip tried to compile one and ran out of time." A `Downloading <file>` line, or a progress bar (`━`) with `kB/s` or `MB/s`:
   `network`, infra, "Downloads were too slow: the step ran out of time mid-download."
5. `timedOut`: `too-slow`, needs-you, "A setup step did not finish in its time limit."
6. `unknown`, needs-you, not confident, "Setup failed for a reason the rules don't know."

`tests-fail`, `port-never-opened` and `unknown` only say where it stopped. When there are `errors`, ask for each error line alone (as a text of its own, without stdout or a time limit), in their order: the first with another cause is the answer, and its fingerprint is built on that line without ` (45 times)`.
If none has one, add to the summary: "Setup failed for a reason the rules don't know. The most frequent error: <first error line, 180 characters>".

## The fingerprint: the id of a failure

It names the branch, the pull request and the fix's record, so it must stay exactly like this (`tests/fixtures/failures.json` has the real ones): the first 12 hex characters of the SHA-256 of `<repo>|<step>|<cause>|<line>`. The line, with all digits removed, is the first line of the text that has one of these old words, else the first
line that one of the rules above matches, else empty:

- any case: Failed to build, requires a different Python, No matching distribution found, maturin, pg_config executable not found, metadata-generation-failed
- any case: `fatal error: ` and later in the line `.h: No such file`; `command 'gcc' failed`; `error: command 'x86_64-linux-gnu-gcc'`
- any case: KeyError, API key, api_key, not set, needs-secret, command not found, `: not found`, `ModuleNotFoundError: No module named`, Cannot find module, port never opened
- any case: Temporary failure in name resolution, ReadTimeoutError, Connection reset, ETIMEDOUT, ECONNRESET, Could not resolve host

Tests: `node --import tsx --test tests/diagnose-ids.test.ts tests/diagnose-real.test.ts tests/diagnose.test.ts`
