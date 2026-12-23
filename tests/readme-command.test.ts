// One README line as a command for a newcomer on Linux: prompts, comments, Windows spellings, and lines that are no commands.
import test from "node:test";
import assert from "node:assert/strict";
import { coreCommand, isKnownCommand, readCommand, splitComment, stripPrompt, translateWindows } from "../src/readme/command.js";

const typed = (line: string, lang = "bash") => readCommand(line, lang)?.command ?? null;

test("prompts of every kind are taken off", () => {
  assert.deepEqual(stripPrompt("PS C:\\Users\\me\\app> npm start"), { cmd: "npm start", prompted: true, windows: true });
  assert.deepEqual(stripPrompt("C:\\code\\app>npm start"), { cmd: "npm start", prompted: true, windows: true });
  assert.deepEqual(stripPrompt("(venv) $ pip install x"), { cmd: "pip install x", prompted: true, windows: false });
  assert.deepEqual(stripPrompt("me@laptop:~/app$ npm start"), { cmd: "npm start", prompted: true, windows: false });
  assert.deepEqual(stripPrompt("> npm start"), { cmd: "npm start", prompted: false, windows: false });
  assert.deepEqual(stripPrompt("npm start"), { cmd: "npm start", prompted: false, windows: false });
  assert.equal(stripPrompt("PS> npm start").windows, true);
});

test("a comment is split off, but a # inside quotes or a word stays", () => {
  assert.deepEqual(splitComment("npm run dev   # http://localhost:3000"), { cmd: "npm run dev", comment: "# http://localhost:3000" });
  assert.deepEqual(splitComment('curl -H "X: #1" localhost'), { cmd: 'curl -H "X: #1" localhost', comment: "" });
  assert.deepEqual(splitComment("git checkout fix#12"), { cmd: "git checkout fix#12", comment: "" });
  assert.deepEqual(splitComment("# only a comment"), { cmd: "", comment: "# only a comment" });
});

test("Windows spellings become their Linux form", () => {
  for (const [windows, linux] of [
    ["py -3.12 -m venv venv", "python -m venv venv"],
    ["py app.py", "python app.py"],
    ["copy .env.example .env", "cp .env.example .env"],
    ["venv\\Scripts\\activate", ". venv/bin/activate"],
    ["venv\\Scripts\\activate.bat", ". venv/bin/activate"],
    ["& .venv\\Scripts\\Activate.ps1", ". .venv/bin/activate"],
    ["source .venv/Scripts/activate", ". .venv/bin/activate"],
    ["python -m venv .venv && .venv\\Scripts\\activate", "python -m venv .venv && . .venv/bin/activate"],
    [".venv\\Scripts\\python.exe -m pip install -r requirements.txt", ".venv/bin/python -m pip install -r requirements.txt"],
    [".venv/Scripts/python -m pytest", ".venv/bin/python -m pytest"],
    [".venv\\Scripts\\python.exe scripts\\generate.py", ".venv/bin/python scripts/generate.py"],
  ]) assert.equal(translateWindows(windows, false), linux);
  assert.equal(translateWindows('$env:APP_ENV="dev"', true), 'export APP_ENV="dev"');
  assert.equal(translateWindows("python scripts\\seed.py", true), "python scripts/seed.py", "a line from a Windows block");
  assert.equal(translateWindows("python.exe app.py", true), "python app.py");
  assert.equal(translateWindows("python -c \"print('a\\n')\"", false), "python -c \"print('a\\n')\"", "a Linux line keeps its backslashes");
});

test("what a command really starts", () => {
  for (const [line, core] of [
    ["cd frontend && npm install && npm run dev", "npm run dev"],
    ["PORT=3000 DEBUG=1 npm start", "npm start"],
    ["uv run uvicorn app:app", "uvicorn app:app"],
    ["poetry run python -m app", "python -m app"],
    [".venv/bin/python -m pytest", "python -m pytest"],
    ["./venv/bin/uvicorn app:app", "uvicorn app:app"],
    ["python3 app.py", "python app.py"],
    ["python3.12 -m venv venv", "python -m venv venv"],
    ["npm --prefix web run dev", "npm run dev"],
    ["pip install -r requirements.txt", "pip install -r requirements.txt"],
  ]) assert.equal(coreCommand(line), core);
});

test("known commands", () => {
  for (const c of ["pip install x", "npm ci", "docker compose up", "python3.12 -m venv v", "./run.sh --all", ".venv/bin/pytest -q", "source x"]) assert.equal(isKnownCommand(c), true, c);
  for (const c of ["app/", "config.py", "Sensor", "DATABASE_URL=x", "{"]) assert.equal(isKnownCommand(c), false, c);
});

test("a README line as a command, or null", () => {
  assert.deepEqual(readCommand("npm run dev  # http://localhost:3000", "bash"), { command: "npm run dev", comment: "# http://localhost:3000", translated: false });
  assert.deepEqual(readCommand("PS C:\\x> py app.py", "powershell"), { command: "python app.py", comment: "", translated: true });
  assert.equal(typed("# a comment"), null);
  assert.equal(typed(""), null);
  assert.equal(typed("systemctl start app"), "systemctl start app", "a bash block is trusted");
  // A block with no language tag holds commands only where a line starts with a known command or a prompt.
  assert.equal(typed("pip install x", ""), "pip install x");
  assert.equal(typed("$ ./configure", ""), "./configure");
  assert.equal(typed("some words", ""), null);
  assert.equal(typed("npm install", "json"), "npm install");
  assert.equal(typed('"name": "app"', "json"), null);
});

test("diagrams and file trees are never commands", () => {
  for (const line of ["[Sensor Simulator]  --POST readings-->  [Ingestion API (FastAPI)]", "|", "v", "/", "├── app.py", "│   └── models.py", "[Ingestion API] --> [Postgres]", "app/", "config.py   # settings", "src/main.ts"]) {
    assert.equal(typed(line, ""), null, line);
    assert.equal(typed(line, "bash"), null, line);
  }
});
