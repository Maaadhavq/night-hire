Build piece 2 of Night Hire: the container runner and the README reader (deterministic parts of the New Hire).
Dependencies are installed. Do not run `npm install` or anything that needs the network, and do not write outside this
folder. Reuse `src/paths.ts`, `src/log.ts`, `src/state.ts`.

1. `src/podman.ts` (rootless podman 4.9 is on PATH; never call docker):
   - `runInContainer(opts)` with `opts = { image, runId, repoDir, script, timeoutSec, env? }`:
     runs `podman run --rm --pull=never --label night-hire.run=<runId> --network=slirp4netns -v <repoDir>:/work:Z -w /work
     <image> bash -lc <script>` through `child_process.spawn` (no shell string concatenation of user text: pass args as an
     array). Kill it after `timeoutSec` (`podman kill` by label, then the process). Return
     `{ exitCode, timedOut, durationMs, stdoutTail, stderrTail }` (last 4,000 characters of each).
   - `sweepContainers(runId?)`: `podman ps -aq --filter label=night-hire.run[=<runId>]` then `podman rm -f` each. Used at
     start-up to remove leftovers from a killed run.
   - Images: `python:3.12-slim`, `python:3.13-slim`, `python:3.14-slim`, `node:22-slim` (all under `docker.io/library/`).
     `pickImages(lang)` returns the three Python images for `python`, the Node image for `node`.
   - Make the podman binary and the spawn function injectable so tests can fake them.

2. `src/readme.ts`:
   - `extractSetupScript(readmeText, { os: "linux" })` returns
     `{ steps: Step[], findings: Finding[] }` where a `Step` is `{ n, command, source: "readme" | "inferred",
     line }` and a `Finding` is `{ kind, line, detail }`.
   - Take commands from fenced code blocks marked `bash`, `sh`, `shell`, `console`, `zsh` or unmarked blocks that look like
     shell (start with `pip`, `python`, `python3`, `py`, `npm`, `npx`, `node`, `git`, `cd`, `source`, `uv`, `poetry`,
     `make`, `docker`, `export`, `cp`, `mkdir`). Strip leading `$ ` prompts. Skip comment lines.
   - Skip `git clone ...` and `cd <repo-name>` (the repo is already mounted at /work) but keep other `cd`.
   - Windows-only commands become findings and a Linux translation step marked `inferred`:
     `py -m venv X` -> `python -m venv X`; `X\Scripts\activate` -> `. X/bin/activate`; `py file.py` ->
     `python file.py`; `.bat` / `.ps1` / `powershell` lines -> finding `windows-only` with no translation.
   - Long-running commands (`uvicorn`, `flask run`, `streamlit run`, `npm start`, `npm run dev`, `python manage.py
     runserver`) become a step with `background: true` and a `readyCheck` (`port` guessed from the command or 8000 for
     uvicorn, 5000 flask, 8501 streamlit, 3000 node).
   - No setup commands at all -> finding `no-setup-steps`; then add inferred steps: `pip install -r requirements.txt` if
     that file is mentioned or listed, `npm install` for Node.
   - Placeholders like `<your-api-key>`, `YOUR_KEY`, `sk-...` -> finding `needs-secret`.
   - `toShellScript(steps)` joins the steps into one bash script with `set -e`, an `echo "::step <n>::"` marker before each
     step (so the log can tell which step failed), background steps started with `&` followed by a wait-for-port loop
     (30 seconds, using bash `/dev/tcp`), and `kill %1` at the end.
   - `failedStep(stdout)` returns the last `::step <n>::` marker seen.

3. Tests (`tests/podman.test.ts` with a fake spawn, `tests/readme.test.ts` with small README strings):
   fenced blocks become steps in order; `$ ` prompts are stripped; a Windows README gives a `windows-only` finding and
   translated steps; a README with no commands gives `no-setup-steps` plus inferred steps; a `uvicorn` line becomes a
   background step with port 8000; `toShellScript` contains the step markers; `failedStep` finds the right step;
   `runInContainer` builds the exact podman argument array above and reports a timeout.

Run `npm test` and `npx tsc -p . --noEmit` and fix until both pass.
