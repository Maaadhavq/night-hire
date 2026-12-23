// READMEs of real repos that the reader got wrong on the night of 22 Dec, and what a newcomer on Linux would type.
import test from "node:test";
import assert from "node:assert/strict";
import { extractSetupScript, postgresFor, prerequisites, splitComment, stripPrompt, toShellScript, translateWindows } from "../src/readme.js";

const fence = (lang: string, ...lines: string[]) => ["```" + lang, ...lines, "```", ""].join("\n");
const commands = (readme: string, lang?: "python" | "node") => extractSetupScript(readme, lang).steps.map((s) => s.command);

test("a PowerShell session copied with its prompts (sales-etl-pipeline)", () => {
  const readme = [
    "## Setup",
    fence("powershell", "PS C:\\Users\\me\\sales-etl-pipeline> python -m venv .venv", "PS C:\\Users\\me\\sales-etl-pipeline> .venv\\Scripts\\python.exe -m pip install -r requirements.txt"),
    "## Run it",
    fence("powershell", ".venv\\Scripts\\python.exe scripts\\generate_sample_data.py", ".venv\\Scripts\\python.exe run_pipeline.py", ".venv\\Scripts\\python.exe -m pytest -v"),
  ].join("\n");
  const { steps, findings } = extractSetupScript(readme);
  assert.deepEqual(steps.map((s) => s.command), [
    "python -m venv .venv",
    ".venv/bin/python -m pip install -r requirements.txt",
    ".venv/bin/python scripts/generate_sample_data.py",
    ".venv/bin/python run_pipeline.py",
    ".venv/bin/python -m pytest -v",
  ]);
  assert.deepEqual(steps.map((s) => s.kind), ["setup", "setup", "run", "run", "test"]);
  assert.ok(findings.some((f) => f.kind === "windows-only"));
});

test("a comment after a command never becomes part of it (sensor-dashboard, linguistic-alpha)", () => {
  const { steps } = extractSetupScript(fence("bash", "npm install", "npm run dev          # http://localhost:3000"), "node");
  assert.deepEqual(steps.map((s) => s.command), ["npm install", "npm run dev"]);
  assert.equal(steps[1].readyCheck?.port, 3000);
  assert.deepEqual(commands(fence("bash", "source venv/bin/activate  # On Windows use `venv\\Scripts\\activate`")), ["source venv/bin/activate"]);
  assert.deepEqual(splitComment('curl -H "X: #1" localhost'), { cmd: 'curl -H "X: #1" localhost', comment: "" });
});

test("prompts of every kind are taken off", () => {
  assert.equal(stripPrompt("(venv) $ pip install x").cmd, "pip install x");
  assert.equal(stripPrompt("me@laptop:~/app$ npm start").cmd, "npm start");
  assert.equal(stripPrompt("C:\\code\\app>npm start").cmd, "npm start");
  assert.equal(stripPrompt("PS> npm start").windows, true);
});

test("Windows paths and variables become their Linux form", () => {
  assert.equal(translateWindows(".venv\\Scripts\\activate", false), ". .venv/bin/activate");
  assert.equal(translateWindows(".venv/Scripts/python -m pytest", false), ".venv/bin/python -m pytest");
  assert.equal(translateWindows("$env:APP_ENV=\"dev\"", true), 'export APP_ENV="dev"');
  assert.equal(translateWindows("py -3.12 -m venv venv", false), "python -m venv venv");
  assert.equal(translateWindows("python -c \"print('a\\n')\"", false), "python -c \"print('a\\n')\"", "a Linux line keeps its backslashes");
});

test("uv is installed first when the README asks for it, and the other language's steps are left out (mandate-retry-sequencer)", () => {
  const readme = [
    "Requires [uv](https://docs.astral.sh/uv/) and Node 22+.",
    fence("bash", "uv sync --extra dev   # creates .venv", ".venv/Scripts/python -m backend.scripts.generate_data --seed 42", ".venv/Scripts/python -m uvicorn backend.app.main:app --port 8000"),
    "Dashboard:",
    fence("bash", "cd frontend && npm install && npm run dev  # http://localhost:5173"),
    fence("bash", ".venv/Scripts/python -m pytest", "curl -s localhost:8000/health"),
    "To retrain the scorer:",
    fence("bash", ".venv/Scripts/python -m backend.scripts.train_scorer"),
  ].join("\n");
  const { steps } = extractSetupScript(readme, "python");
  assert.deepEqual(steps.map((s) => s.command), [
    "uv sync --extra dev",
    ".venv/bin/python -m backend.scripts.generate_data --seed 42",
    ".venv/bin/python -m uvicorn backend.app.main:app --port 8000",
    ".venv/bin/python -m pytest",
  ]);
  assert.equal(steps[2].server, true);
  assert.deepEqual(prerequisites(readme, steps, "python"), ["pip install -q uv"]);
  assert.deepEqual(prerequisites(fence("bash", "uv sync"), steps, "python"), [], "never mentioned in words: the gap the check should find");
});

test("deployment, evaluation and one-off sections are not setup (onlabel)", () => {
  const readme = [
    "## Run it", fence("bash", "pip install -r requirements.txt", "uvicorn app:app --port 8060"),
    "## Evaluation", fence("bash", "python evals/run_all.py"),
    "## Deployment", "### On the server", fence("bash", "sudo apt install nginx", "systemctl restart app"),
  ].join("\n");
  assert.deepEqual(commands(readme), ["pip install -r requirements.txt", "uvicorn app:app --port 8060"]);
});

test("numbered steps with inline commands count, and a settings file asked for in words is created (inventory-management-api)", () => {
  const readme = "## How to run\n1. Install dependencies: `pip install -r requirements.txt`\n2. Configure `.env`: Copy `.env.example` to `.env` and add your `DATABASE_URL`.\n3. Start: `uvicorn app.main:app --reload`\n";
  assert.deepEqual(commands(readme), ["pip install -r requirements.txt", "cp .env.example .env", "uvicorn app.main:app --reload"]);
});

test("the PostgreSQL a README asks for is found by name, never its password", () => {
  const env = "DATABASE_URL=postgresql://postgres:hunter2@localhost:5432/employee_db\n";
  assert.equal(postgresFor("Make sure you have PostgreSQL running locally.", env), "postgres/employee_db");
  assert.equal(postgresFor("Needs PostgreSQL. Create a database named `shop`.", ""), "postgres/shop");
  assert.equal(postgresFor("Runs on SQLite.", env), "", "not asked for");
  assert.equal(postgresFor("Uses Postgres on RDS.", "DATABASE_URL=postgresql://app:x@db.example.com:5432/app"), "", "a remote one is not ours to start");
});

test("the script waits for a server to open a port, lets a script finish, and answers apt's question", () => {
  const { steps } = extractSetupScript(fence("bash", "sudo apt-get install libgomp1", "python seed.py", "uvicorn app:app"));
  const script = toShellScript(steps, ["pip install -q uv"]);
  assert.match(script, /::step 0::[\s\S]*pip install -q uv/);
  assert.match(script, /Assume-Yes/);
  assert.match(script, /timeout 900 apt-get install libgomp1/);
  assert.match(script, /never started listening/);
  assert.equal((script.match(/never started listening/g) ?? []).length, 1, "only the server has to open a port");
});
