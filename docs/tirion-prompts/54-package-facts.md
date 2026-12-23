Write `src/pypi.ts` and `src/facts.ts` again. Tirion fixes projects without a network, so the crew looks up what it can't know: which release installs without compiling, which package an import or a system library comes from.
A "wheel" is a ready-made build. Read `src/state.ts` and `src/paths.ts`.

## `src/pypi.ts`

Package names are compared in lower case, with every run of `-`, `_` and `.` as one `-`. A version counts only when it is numbers and dots (no `1.0rc1`), and is compared number by number (2.9.10 is newer than 2.9.9).

- `type Fetcher = (url: string) => Promise<any | null>`. Every function below that asks PyPI has a last parameter `get: Fetcher`, by default the polite one: each page (`https://pypi.org/pypi/<name>/json` or `…/<name>/<version>/json`) is asked once a night and kept in `<workDir>/pypi-cache.json`; 150 ms between requests, 15 seconds at most, header
  `User-Agent: night-hire`. It returns and keeps only `{ requires_dist: string[], releases?: string[] (the version numbers), files: string[] (file names of "urls") }`, or null for a page that does not exist. When PyPI can't be reached: null, and not kept.
- `interface WheelFix { pkg: string; from: string; to: string; via?: { dep: string; version: string } }`
- `parsePins(requirements): Map<string, { name, version }>`: the `name==version` lines, by compared name. Extras (`pydantic[email]==2.10.4`), spaces around `==`, and a marker or comment after the version are allowed.
- `hasWheelFor(files, py): boolean`: does one of these files install on Python `py` ("3.14") on Linux x86_64 without compiling? `…-py3-none-any.whl` and `…-py2.py3-none-any.whl` always; else the file is a `manylinux…x86_64….whl` and has `-cp314-cp314-`, or `-cp3N-abi3-` with N at most 14. `cp314t` is another Python: no.
- `failingPackage(output): string | null`: from pip's words `╰─> pydantic-core` (a name begins with a letter or a digit), `Failed building wheel for x` or `Failed to build wheel for x`; else the package of the last `Downloading <name>-<version>.tar.gz`, the archive pip was compiling; else null.
- `findWheelFix(failing, requirements, py, get?): Promise<WheelFix | null>`: the smallest change of a pin that gives `failing` a ready-made build. Newer releases are tried from the oldest on, 40 at most.
  1. It is pinned itself: the first newer release of it that `hasWheelFor`. None: null.
  2. Else a pinned package that depends on it (`requires_dist` of the pinned version; look at the first 30 pins): its first newer release whose own `requires_dist` pins `failing` exactly (`pydantic-core==2.41.1`, ignoring entries with `extra ==`) at a version that `hasWheelFor`. `via` says which version of `failing` that is.
- `describeWheelFix(fix, py)`: "pydantic 2.12.0 is the oldest release after 2.10.4 whose pydantic-core (2.41.1) has a ready-made build for Python 3.14 on Linux x86_64"; without `via`: "x 2.9.11 is the oldest release after 2.9.9 with a ready-made build for Python 3.14 on Linux x86_64".
- `newestMajors(requirements, get?): Promise<string[]>`: lines `name>=2.0.0` without any other limit (extras and a comment or marker allowed; the first 60 lines) whose newest release has a higher first number: "pandas (asks for >=2.0.0, installs 3.1.2)".
- `releaseChoice(pkg, requirements, py, get?): Promise<string | null>`: only for a requirement without an upper limit (`name` or `name>=x`, else null). Its releases from `x` on form series ("1.7" for 1.7.2); take the last 12 series, null when there are fewer than two. The first series whose last release `hasWheelFor`:
  "the error comes from `scikit-learn`, which has no upper limit and installs 1.9.0 today; its release series are 1.3, 1.6, 1.7, 1.8, 1.9, and 1.7 is the oldest with a ready-made build for Python 3.14, so an upper limit has to allow 1.7". No such series: null.

## `src/facts.ts`

`factsFor(f: { cause, output, requirements, py?, files?: Record<string, string>, installed?: string[] }, ops: FactOps = {}): Promise<string[]>`, one sentence per fact, `[]` when there is nothing to add. `FactOps` replaces the three questions to PyPI in tests: `wheelFix` (else `findWheelFix`), `majors` (else `newestMajors`), `choice` (else `releaseChoice`).
`files` are the project's requirements files by name, `installed` the ones the README's steps install. One small function per cause:

- `no-wheel-for-python`, with `py`, a `failingPackage` and requirements: `describeWheelFix` of the fix, if there is one.
- `module-not-found`: the first part of the module's name (`sklearn` of `sklearn.svm`). When its package has another name: "the import `yaml` comes from the PyPI package `PyYAML`". The table: psycopg → psycopg[binary], psycopg2 → psycopg2-binary, cv2 → opencv-python-headless, PIL → pillow, sklearn → scikit-learn, yaml → PyYAML,
  dotenv → python-dotenv, bs4 → beautifulsoup4, jose → python-jose[cryptography], jwt → PyJWT, multipart → python-multipart, skimage → scikit-image, fitz → PyMuPDF.
  - Another requirements file that is not installed lists the package (any case, `-`, `_` and `.` alike): "`requirements-app.txt` already lists it, with the other packages the app needs, but the README's step installs only `requirements-dev.txt`: the line `-r requirements-app.txt` in `requirements-dev.txt` brings them all at once".
    Not when one of the two files already includes the other with `-r`.
  - `psycopg`, and the requirements have a line that begins with `psycopg2`: "since SQLAlchemy 2.1 a plain `postgresql://` address uses psycopg (version 3), not psycopg2, so the project now needs both or a cap on SQLAlchemy".
- `missing-system-library`: the file in `x.so.1: cannot open shared object file` or `fatal error: x.h: No such file`: "`libgomp.so.1` is in the Debian and Ubuntu package `libgomp1`". The table: libgomp.so.1 → libgomp1, libGL.so.1 → libgl1, libglib-2.0.so.0 → libglib2.0-0, libsndfile.so.1 → libsndfile1, libpq.so.5 → libpq5,
  libstdc++.so.6 → libstdc++6, Python.h → python3-dev, libpq-fe.h → libpq-dev.
- `tests-fail` and `unknown`: an error line that begins with a package's name (`sklearn.utils._param_validation.InvalidParameterError: …`, maybe after pytest's `E   `) blames that package: the answer of `choice`, if `py` is known and it has one, is the only fact. Else, when `majors` finds some:
  "these requirements have no upper limit and now install a newer major version than the project was written for: <them, joined with a comma and a space>".

Tests: `node --import tsx --test tests/facts.test.ts tests/pypi.test.ts tests/diagnose-real.test.ts`
