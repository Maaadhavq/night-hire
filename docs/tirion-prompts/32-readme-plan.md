Build `src/readme/plan.ts` (which commands of a README a newcomer types, and in which order) and `src/readme/needs.ts` (what the README tells them to have first).
Read `src/readme/types.ts`, `src/readme/command.ts`, `src/readme/blocks.ts`. Don't copy from the old `src/readme.ts`; write this from the task. The golden test holds 15 real READMEs with the exact plan for each: when one differs,
read that README and find out which rule below you missed.

## `src/readme/plan.ts`

`extractSetupScript(readme, lang?: Lang): { steps: Step[]; findings: Finding[] }`. `lang` is the language of the container; without it, commands of both languages count.

**Collect** every line of `codeLines` that `readCommand` accepts. No commands at all: use `numberedCommands`. Then drop `git clone ...`, and a plain `cd <folder>` (one word, no `/`) directly after it: the newcomer already is in
the fresh clone.

**Decide** for each command, in this order (`core` = `coreCommand(command)`):

1. A heading above it, at any level, names a section a newcomer skips: the words deploy, deploying, deployment, production, evaluate, evaluation, benchmark(s), release, releasing, publish, publishing, contributing. Leave it out.
2. It can't run in this container. Leave it out and note a finding (each kind once, severity `info`):
   - docker, docker-compose, podman: `docker-step-skipped`, "Docker steps are not run inside the clean container; the plain setup path is tested instead"
   - ollama: `local-model-step-skipped`, "Steps that need a local AI model (Ollama) are not run in the container"
   - brew, choco, winget, scoop: `other-system-step-skipped`, "Commands for macOS or Windows package managers are not run on Linux"
   - the other language's tools: `other-language-step-skipped`, "The other language's part of the project is not checked in this container". Node: npm, npx, yarn, pnpm, node, next, vite. Python: pip, pip3, python, uv, poetry,
     pipenv, uvicorn, gunicorn, flask, streamlit, pytest, ruff, alembic, jupyter.
   - curl or wget to localhost or 127.0.0.1: counts as a usage example (see 4).
   After a Docker or Ollama step, commands that run something in the same section (the same headings) can't work either: they count as usage examples.
3. `alternative`, and there is a step already: leave it out.
4. What kind of step is it?
   - test: pytest, python -m pytest, python -m unittest, npm/pnpm/yarn test or run test, ruff, flake8, mypy, tox
   - server (a run step that has to open a port): uvicorn, gunicorn, hypercorn, flask run, streamlit run, jupyter notebook or lab, npm/pnpm/yarn dev, start, serve or preview (also after `run`), vite, next dev or start (also after
     npx), `npx serve` and `npx http-server` (also with `--yes` or `-y`), python -m with uvicorn, gunicorn, http.server, flask or streamlit, python manage.py runserver
   - run: `python <file>.py`, `python -m <module>`, `node <file>.js` (or .mjs, .cjs). Not setup.py, not `manage.py migrate`, not `-m venv`, `-m pip`, `-m ensurepip`.
   - setup: everything else.
   Of the commands that run something, only those of the first code block that has any count, up to and including its first server. Later ones are usage examples, and so are those with an intro that holds "once", "optional",
   "optionally", "if you", "alternatively", "to rebuild", "to retrain" or "to regenerate".
5. The same command was typed before in the same folder (a `cd` step changes the folder): leave it out.

**Steps** are `{ n, command, source, kind }`, numbered from 1. `source` is `inferred` when the command was translated, else `readme`. A run step also has `background: true` and `server` (true or false); a server has
`readyCheck: { port }`: from `--port 8001`, `--port=8001`, `--server.port 8503` or `-p 5000` in the command, else from `localhost:3000` or `127.0.0.1:3000` in its comment, else 8000.

**The settings file**: when there are steps, none of them copies something to `.env`, and `envFileCommand` gives a command, put it (setup, inferred) before the first run step, or at the end, and number the steps again.

**Other findings**: `windows-only`, "Windows commands were translated for Linux" (info), when a line was translated; `usage-examples-skipped`, "<n> more run commands not executed" (info); `needs-secret`, "Requires secret
configuration" (warning), when the README asks for a key: a placeholder (`<your-api-key>`, `your_api_key`, `your-token`, `your-secret`), a variable that ends in API_KEY, _TOKEN, _SECRET or PASSWORD followed by `=`, or `sk-` with four
letters or digits; `no-setup-steps`, "No setup steps found in README" (warning), when there are no steps.

## `src/readme/needs.ts`

- `postgresFor(readme, envExample = ""): string`: the local PostgreSQL a README asks for, as `user/database`, or `""`. The word postgres (ignore case) must be in the README. Take user and database from the first address
  `postgres://`, `postgresql://` or `postgresql+psycopg://` with the host localhost or 127.0.0.1 (port 5432 or none), first in `envExample`, then in the README. The password is never returned. Without an address: the name in "create a
  (new, local, empty) database named `shop`" or "called shop" in the prose, or in `createdb shop`, with the user `postgres`.
- `prerequisites(readme, steps, lang?): string[]`: installs of tools that the steps use and the prose tells the reader to have. uv: `pip install -q uv` (docs.astral.sh/uv); poetry: `pip install -q poetry` (python-poetry.org); pipenv:
  `pip install -q pipenv` (pipenv.pypa.io), all python; pnpm: `npm install -g pnpm` (pnpm.io), node. The prose asks for a tool when it holds the tool's website, or a line with the tool's name as a word of its own and one of: require,
  requires, requirements, need, needs, prerequisite, prerequisites, install, with. A tool that is used without ever saying so is left missing: that gap is what the check should find.

Keep functions small: one per decision, and one table per list of tools.

Tests: `node --import tsx --test tests/readme-plan.test.ts tests/readme-golden.test.ts`
