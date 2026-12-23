Build the first two files of the README reader: `src/readme/types.ts` and `src/readme/command.ts`. The reader turns a README into the commands a newcomer on a clean Linux machine types. This part reads ONE line.
The old `src/readme.ts` stays as it is for now; don't copy from it, write this from the task.

## `src/readme/types.ts` (types only)

- `Lang = "python" | "node"`
- `Step`: `n: number`, `command: string`, `source: "readme" | "inferred"` (inferred: not typed in the README exactly like this), `kind?: "setup" | "run" | "test"`, `background?: boolean`, `server?: boolean`,
  `readyCheck?: { port: number }`.
- `Finding`: `kind` (one of `windows-only`, `needs-secret`, `no-setup-steps`, `usage-examples-skipped`, `docker-step-skipped`, `local-model-step-skipped`, `other-system-step-skipped`,
  `other-language-step-skipped`), `message: string`, `severity: "info" | "warning" | "error"`.
- `CodeLine`: one line of a code block: `text`, `lang` (strings), `block: number`, `headings: string[]`, `intro: string`, `alternative: boolean`.
- `Command`: `command: string`, `comment: string`, `translated: boolean`.

## `src/readme/command.ts`

Work with words (`line.split(" ")`), `startsWith` and small patterns rather than one big regular expression.

- `WINDOWS_FENCES`: a `Set` of the code block languages powershell, pwsh, ps1, cmd, bat.
- `stripPrompt(line): { cmd, prompted, windows }`: takes a shell prompt off. First an environment's name: `(venv) `. Then `PS C:\x> `, `PS> ` or `C:\x>` (prompted and windows); or `$ `, `me@pc:~/app$ ` (prompted).
  A leading `> ` is taken off too, but does not count as a prompt.
- `splitComment(line): { cmd, comment }`: the comment starts at the first `#` that stands at the beginning or after a space, and is not inside single or double quotes. `comment` keeps its `#`. `cmd` is trimmed.
- `translateWindows(cmd, windowsLine: boolean): string`: the same command on Linux:
  - `py app.py` and `py -3.12 -m venv v` start with `python `; `copy a b` becomes `cp a b`; `$env:NAME="x"` becomes `export NAME="x"`;
  - `<venv>\Scripts\activate` (also with `.bat` or `.ps1`, with `/`, after `&`, `source`, `.` or `call`, or after `&&`) becomes `. <venv>/bin/activate`;
  - `<venv>\Scripts\python.exe` (any program in that folder, with or without `.exe`) becomes `<venv>/bin/python`;
  - when something above changed, or `windowsLine` is true: `python.exe`, `pip.exe`, `node.exe`, `npm.exe` at the start lose `.exe`, and words that are only a path with backslashes (`scripts\seed.py`) get slashes.
    A Linux line that needed none of this keeps its backslashes (`print('a\n')`).
- `coreCommand(cmd): string`: what a command really starts: the last part of `a && b` or `a; b`; without leading `NAME=value` words; without `uv run`, `poetry run`, `pipenv run`; without a virtual environment's
  path (`.venv/bin/python` is `python`); `python3` and `python3.12` are `python`; without npm's, pnpm's or yarn's folder option (`npm --prefix web run dev` is `npm run dev`; also `-C <dir>` and `--cwd <dir>`).
- `isKnownCommand(cmd): boolean`: its first word is one of pip, pip3, python, python3, py, uv, poetry, pipenv, conda, npm, npx, yarn, pnpm, node, git, cd, source, ., export, cp, copy, mv, mkdir, make, docker, docker-compose,
  podman, uvicorn, gunicorn, flask, streamlit, pytest, jupyter, alembic, curl, wget, chmod, bash, sh, sudo, apt, apt-get, brew, ruff, ollama, or `python3.<n>`; or it is a program in a `bin/` folder
  (`.venv/bin/pytest`), or starts with `./`.
- `readCommand(text, lang): Command | null`: one line of a code block as a command, or null when it is none:
  1. Empty lines and lines that start with `#`: null. Take the prompt off, then split the comment off (nothing left: null).
  2. Diagrams are no commands: a line that starts with a `[box]`, holds `-->`, `<--` or a box-drawing character (`─│┌┐└┘├┤┬┴┼═║╔╗╚╝`), or is only `|`, `+`, `/`, `\`, `v` or `^`.
  3. `translateWindows`; the line is a Windows line when its prompt was one or its block is in `WINDOWS_FENCES`. `translated` says whether that changed the command.
  4. Which blocks hold commands: bash, sh, shell, console, zsh and the Windows ones: every line. A block without a language (`""`): only known commands and lines with a prompt. Any other language (json, python):
     only known commands.
  5. A line of a file tree is no command: it starts with a folder (`app/`) or a file name (`config.py`, `src/main.ts`), and is not a known command.

Tests: `node --import tsx --test tests/readme-command.test.ts`
