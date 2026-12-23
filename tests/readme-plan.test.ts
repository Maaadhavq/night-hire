// The setup plan of a README: which commands a newcomer types, in which order, and which they leave alone.
import test from "node:test";
import assert from "node:assert/strict";
import { extractSetupScript } from "../src/readme/plan.js";
import { postgresFor, prerequisites } from "../src/readme/needs.js";

const fence = (lang: string, ...lines: string[]) => ["```" + lang, ...lines, "```", ""].join("\n");
const plan = (readme: string, lang?: "python" | "node") => extractSetupScript(readme, lang);
const commands = (readme: string, lang?: "python" | "node") => plan(readme, lang).steps.map((s) => s.command);
const kinds = (readme: string, lang?: "python" | "node") => plan(readme, lang).findings.map((f) => f.kind).sort();

test("steps are numbered, sorted by what they do, and a server names its port", () => {
  const { steps, findings } = plan(fence("bash", "pip install -r requirements.txt", "python seed.py", "uvicorn app:app", "pytest"));
  assert.deepEqual(steps, [
    { n: 1, command: "pip install -r requirements.txt", source: "readme", kind: "setup" },
    { n: 2, command: "python seed.py", source: "readme", kind: "run", background: true, server: false },
    { n: 3, command: "uvicorn app:app", source: "readme", kind: "run", background: true, server: true, readyCheck: { port: 8000 } },
    { n: 4, command: "pytest", source: "readme", kind: "test" },
  ]);
  assert.deepEqual(findings, []);
});

test("servers, scripts, tests and plain setup", () => {
  const kind = (command: string) => { const s = plan(fence("bash", command)).steps[0]; return s.server ? "server" : s.kind; };
  for (const c of ["gunicorn app:app", "flask run", "streamlit run app.py", "npm run dev", "npm start", "yarn dev", "pnpm run preview", "npx vite", "npx --yes serve .", "npx http-server", "python -m http.server", "python -m streamlit run app.py", "python manage.py runserver", "jupyter lab", "uv run uvicorn app:app", "cd web && npm start"]) assert.equal(kind(c), "server", c);
  for (const c of ["python main.py", "python -m app.main", "node index.js", "node server.mjs"]) assert.equal(kind(c), "run", c);
  for (const c of ["pytest -q", "python -m pytest", "python -m unittest", "npm test", "npm run test", "ruff check ."]) assert.equal(kind(c), "test", c);
  for (const c of ["npm run build", "python -m venv venv", "python -m pip install x", "python setup.py install", "python manage.py migrate", "alembic upgrade head", "npm install"]) assert.equal(kind(c), "setup", c);
});

test("the port comes from the command, then from its comment", () => {
  const port = (line: string) => plan(fence("bash", line)).steps[0].readyCheck?.port;
  assert.deepEqual(["uvicorn a:b --port 8001", "uvicorn a:b --port=8002", "streamlit run a.py --server.port 8503", "npx serve -p 5000", "npm run dev  # http://localhost:3000", "npm run dev  # on 127.0.0.1:4000", "npm run dev"].map(port), [8001, 8002, 8503, 5000, 3000, 4000, 8000]);
});

test("the clone and the way into it are skipped, a subfolder is not", () => {
  assert.deepEqual(commands(fence("bash", "git clone https://github.com/me/app", "cd app", "cd web", "npm ci")), ["cd web", "npm ci"]);
  assert.deepEqual(commands(fence("bash", "cd app", "npm ci")), ["cd app", "npm ci"]);
});

test("only the first block that runs something counts, up to its first server", () => {
  const readme = "## Run\n" + fence("bash", "pip install .", "python seed.py", "python app.py", "uvicorn a:b", "python other.py") + "## Examples\n" + fence("bash", "python example.py", "pip install extra");
  assert.deepEqual(commands(readme), ["pip install .", "python seed.py", "python app.py", "uvicorn a:b", "pip install extra"]);
  const examples = plan(readme).findings.find((f) => f.kind === "usage-examples-skipped");
  assert.equal(examples?.message, "2 more run commands not executed");
});

test("another way to do the same is left out, once something was done", () => {
  assert.deepEqual(commands("Install:\n" + fence("bash", "pip install -r requirements.txt") + "Or with Poetry:\n" + fence("bash", "poetry install") + "Start it:\n" + fence("bash", "python app.py")), ["pip install -r requirements.txt", "python app.py"]);
  assert.deepEqual(commands("Alternatively, use Docker or npm:\n" + fence("bash", "docker compose up", "npm ci"), "node"), ["npm ci"], "the only way there is");
});

test("steps this container can't do are left out and named", () => {
  assert.deepEqual(commands(fence("bash", "docker compose up -d", "ollama pull llama3", "brew install node", "curl localhost:8000/health", "npm ci"), "node"), ["npm ci"]);
  assert.deepEqual(kinds(fence("bash", "docker compose up -d", "ollama pull llama3", "brew install node", "curl localhost:8000/health", "npm ci"), "node"), ["docker-step-skipped", "local-model-step-skipped", "other-system-step-skipped", "usage-examples-skipped"]);
  assert.deepEqual(commands(fence("bash", "pip install .", "npm ci"), "python"), ["pip install ."]);
  assert.deepEqual(commands(fence("bash", "pip install .", "npm ci"), "node"), ["npm ci"]);
  assert.deepEqual(commands(fence("bash", "pip install .", "npm ci")), ["pip install .", "npm ci"], "no language given: everything");
  // What a skipped step was for can't run either.
  const chat = "## Setup\n" + fence("bash", "pip install .") + "## Chat\n" + fence("bash", "ollama serve", "python chat.py") + "## Tests\n" + fence("bash", "pytest");
  assert.deepEqual(commands(chat, "python"), ["pip install .", "pytest"]);
});

test("deployment, evaluation and optional extras are not setup", () => {
  assert.deepEqual(commands("## Run it\n" + fence("bash", "uvicorn app:app") + "## Evaluation\n" + fence("bash", "pip install evals") + "## Deployment\n### On the server\n" + fence("bash", "sudo apt install nginx")), ["uvicorn app:app"]);
  assert.deepEqual(commands("## Use\nTo retrain the model:\n" + fence("bash", "python train.py") + "Scoring one record, once a model exists:\n" + fence("bash", "python score.py")), []);
});

test("the same command twice in the same folder is typed once", () => {
  assert.deepEqual(commands(fence("bash", "npm ci", "npm ci", "cd web", "npm ci")), ["npm ci", "cd web", "npm ci"]);
});

test("a settings file asked for in words comes after the installs, before the app starts", () => {
  const readme = "Copy `.env.example` to `.env`.\n" + fence("bash", "pip install .", "uvicorn a:b");
  assert.deepEqual(plan(readme).steps.map((s) => `${s.n} ${s.source} ${s.command}`), ["1 readme pip install .", "2 inferred cp .env.example .env", "3 readme uvicorn a:b"]);
  assert.deepEqual(commands("Copy `.env.example` to `.env`.\n" + fence("bash", "cp .env.example .env", "npm ci")), ["cp .env.example .env", "npm ci"]);
  assert.deepEqual(commands("Copy `.env.example` to `.env`."), [], "no other step: nothing to set up");
});

test("Windows commands, keys and empty READMEs are pointed out", () => {
  assert.deepEqual(plan(fence("powershell", "py app.py")), {
    steps: [{ n: 1, command: "python app.py", source: "inferred", kind: "run", background: true, server: false }],
    findings: [{ kind: "windows-only", message: "Windows commands were translated for Linux", severity: "info" }],
  });
  assert.deepEqual(kinds("Set `GROQ_API_KEY=...` first.\n" + fence("bash", "npm ci")), ["needs-secret"]);
  assert.deepEqual(kinds("Put <your-api-key> in config.json\n" + fence("bash", "npm ci")), ["needs-secret"]);
  assert.deepEqual(kinds("Counts tokens and hides passwords.\n" + fence("bash", "npm ci")), [], "the word alone is not a key");
  assert.deepEqual(plan("# App\nA nice app.").findings, [{ kind: "no-setup-steps", message: "No setup steps found in README", severity: "warning" }]);
});

test("tools the README tells the reader to have are installed first", () => {
  const uv = plan(fence("bash", "uv sync")).steps;
  assert.deepEqual(prerequisites("Requires [uv](https://docs.astral.sh/uv/) and Node 22.", uv, "python"), ["pip install -q uv"]);
  assert.deepEqual(prerequisites("You need Python 3.12 and uv.", uv, "python"), ["pip install -q uv"]);
  assert.deepEqual(prerequisites("Fast setup.\n" + fence("bash", "uv sync  # needs uv"), uv, "python"), [], "never said in words: the gap the check should find");
  assert.deepEqual(prerequisites("Requires uv.", uv, "node"), []);
  assert.deepEqual(prerequisites("Requires pnpm 9.", plan(fence("bash", "cd web && pnpm install")).steps, "node"), ["npm install -g pnpm"]);
  assert.deepEqual(prerequisites("Requires uv.", plan(fence("bash", "pip install .")).steps, "python"), [], "asked for, but not used");
});

test("the PostgreSQL a README asks for, by name and never with its password", () => {
  assert.equal(postgresFor("Needs PostgreSQL.", "DATABASE_URL=postgresql+psycopg://me:x@localhost:5432/shop\n"), "me/shop");
  assert.equal(postgresFor("Needs Postgres: `postgres://me@127.0.0.1/shop`"), "me/shop");
  assert.equal(postgresFor("Needs PostgreSQL. Create a new local database named `shop`."), "postgres/shop");
  assert.equal(postgresFor("Needs PostgreSQL.\n" + fence("bash", "createdb shop")), "postgres/shop");
  assert.equal(postgresFor("Runs on SQLite.", "DATABASE_URL=postgresql://me:x@localhost/shop"), "", "not asked for");
  assert.equal(postgresFor("Uses Postgres on RDS.", "DATABASE_URL=postgresql://me:x@db.example.com:5432/shop"), "", "a remote one is not ours to start");
});
