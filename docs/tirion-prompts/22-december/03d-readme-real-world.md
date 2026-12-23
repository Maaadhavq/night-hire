Make the README reader (`src/readme.ts`) safe on real READMEs. Rules: no new dependencies, do not run npm (it needs the
network here); test with `node --import tsx --test tests/readme.test.ts` and then `node --import tsx --test tests/*.test.ts`
and `npx tsc -p . --noEmit`. Do not write outside this folder. Keep the exported names and shapes.

I ran it on real READMEs and found three problems:
1. An unlabeled fenced block holding a file tree (`app/`, `config.py   # Settings ...`) became 13 "steps". Fix: inside a
   fence with no language, keep a line only if its first word is a command: `pip`, `pip3`, `python`, `python3`, `py`, `uv`,
   `poetry`, `pipenv`, `conda`, `npm`, `npx`, `yarn`, `pnpm`, `node`, `git`, `cd`, `source`, `.`, `export`, `cp`, `mv`,
   `mkdir`, `make`, `docker`, `docker-compose`, `uvicorn`, `gunicorn`, `flask`, `streamlit`, `pytest`, `jupyter`,
   `alembic`, `curl`, `wget`, `chmod`, `bash`, `sh`. Lines inside `bash` / `sh` / `shell` / `console` / `zsh` fences are
   kept as now.
2. Usage examples were treated as setup. A README often lists several ways to run the app
   (`python jobfinder.py`, `python jobfinder.py --cities Pune`, ...). Running all of them is slow and can hammer outside
   services. Fix: add `kind: "setup" | "run" | "test"` to each step:
   - `run`: a command that starts the app: `uvicorn`, `gunicorn`, `flask run`, `streamlit run`, `npm start`,
     `npm run dev`, `node <file>`, `python manage.py runserver`, `python <file>.py` / `python -m <module>` that is not an
     install or a known setup script (`setup.py`, `manage.py migrate`, `-m venv`, `-m pip`), `jupyter notebook`.
   - `test`: `pytest`, `python -m pytest`, `npm test`, `python -m unittest`.
   - everything else is `setup`.
   - Keep all `setup` steps; keep only the FIRST `run` step; drop later `run` steps and report them in a new finding
     `{ kind: "usage-examples-skipped", detail: "<n> more run commands not executed" }`. Keep `test` steps.
3. `--port 8002` / `-p 8002` / `--server.port 8502` in a run command should set `readyCheck.port`.

`toShellScript(steps)`: run the `run` step in the background and wait up to 90 seconds: success if the port answers (when a
port is known), or if the process is still alive at 90 seconds, or if it exited with code 0; failure if it exits non-zero
first (print `::step <n>:: exited <code>`). Then stop it. Add a `timeout 900` in front of each `setup` and `test` command so
one hung step cannot block the night.

Add tests for: the file-tree block gives 0 steps; three `python jobfinder.py ...` lines give one `run` step and the
`usage-examples-skipped` finding; `uvicorn app:app --port 8002` gives `readyCheck.port === 8002`; `toShellScript` puts
`timeout 900` before a setup command.
