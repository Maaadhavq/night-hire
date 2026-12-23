// The parts of a README: code blocks line by line, the words around them, numbered steps, the settings file.
import test from "node:test";
import assert from "node:assert/strict";
import { codeLines, envFileCommand, numberedCommands, prose } from "../src/readme/blocks.js";

const md = (...lines: string[]) => lines.join("\n");

test("every line of a code block knows its language, block, headings and introduction", () => {
  const lines = codeLines(md("# App", "", "## Setup", "First install:", "", "```bash", "pip install x", "", "pip install y", "```", "", "### Windows", "```powershell", "py app.py", "```", "## Usage", "```", "app --help", "```"));
  assert.deepEqual(lines, [
    { text: "pip install x", lang: "bash", block: 1, headings: ["App", "Setup"], intro: "First install:", alternative: false },
    { text: "pip install y", lang: "bash", block: 1, headings: ["App", "Setup"], intro: "First install:", alternative: false },
    { text: "py app.py", lang: "powershell", block: 2, headings: ["App", "Setup", "Windows"], intro: "", alternative: false },
    { text: "app --help", lang: "", block: 3, headings: ["App", "Usage"], intro: "", alternative: false },
  ]);
});

test("fences: tildes, more than three marks, words after the language, blocks inside a list", () => {
  const texts = (s: string) => codeLines(s).map((l) => `${l.lang}|${l.text}`);
  assert.deepEqual(texts(md("~~~sh", "npm ci", "~~~")), ["sh|npm ci"]);
  assert.deepEqual(texts(md("````markdown", "```bash", "inside", "```", "````", "```bash title=\"Install\"", "npm ci", "```")), ["markdown|```bash", "markdown|inside", "markdown|```", "bash|npm ci"]);
  assert.deepEqual(texts(md("1. Install:", "   ```bash", "   npm ci", "   ```", "2. Start")), ["bash|npm ci"]);
  assert.deepEqual(texts("```bash\nnpm ci"), ["bash|npm ci"], "a block that never ends");
});

test("a long command split over lines is one command", () => {
  const [unix] = codeLines(md("```bash", "docker run \\", "  -p 80:80 \\", "  nginx", "```"));
  assert.equal(unix.text, "docker run -p 80:80 nginx");
  const [windows] = codeLines(md("```powershell", "docker run `", "  -p 80:80 `", "  nginx", "```"));
  assert.equal(windows.text, "docker run -p 80:80 nginx");
});

test("a here-document is one command with its line breaks", () => {
  const lines = codeLines(md("```bash", "cat > .env <<'EOF'", "# local settings", "PORT=8000", "", "EOF", "npm start", "```"));
  assert.deepEqual(lines.map((l) => l.text), ["cat > .env <<'EOF'\n# local settings\nPORT=8000\n\nEOF", "npm start"]);
});

test("another way to do the same is marked", () => {
  const marks = (s: string) => codeLines(s).filter((l) => !l.text.startsWith("#")).map((l) => `${l.text}: ${l.alternative}`);
  assert.deepEqual(marks(md("Install:", "```bash", "pip install -r requirements.txt", "```", "Or with Poetry:", "```bash", "poetry install", "```", "Then start it:", "```bash", "npm start", "```")),
    ["pip install -r requirements.txt: false", "poetry install: true", "npm start: false"]);
  assert.deepEqual(marks(md("```bash", "pip install .", "# or, for development", "pip install -e .", "pytest", "", "app start", "# optional", "app seed", "# then", "app stop", "```")),
    ["pip install .: false", "pip install -e .: true", "pytest: true", "app start: false", "app seed: true", "app stop: false"]);
  assert.deepEqual(marks(md("Or with Poetry:", "```bash", "poetry install", "", "# start it", "poetry run app", "```")), ["poetry install: true", "poetry run app: true"], "the introduction counts for the whole block");
  assert.deepEqual(marks(md("Order the parts first, then:", "```bash", "make", "```")), ["make: false"], "the word, not letters that look like it");
});

test("the words outside the code blocks", () => {
  assert.equal(prose(md("# App", "Needs Docker.", "```bash", "# not prose", "```", "Done.")), "# App\nNeeds Docker.\nDone.");
});

test("numbered steps with commands in the text", () => {
  const readme = md("1. Install dependencies: `pip install -r requirements.txt`", "2. Copy `.env.example` to `.env`", "3) Start: `uvicorn app.main:app --reload`", "- Not numbered: `npm start`", "4. Python: `python`");
  assert.deepEqual(numberedCommands(readme).map((c) => c.command), ["pip install -r requirements.txt", "uvicorn app.main:app --reload"]);
});

test("a settings file that is asked for in words", () => {
  assert.equal(envFileCommand("Copy `.env.example` to `.env` and add your key."), "cp .env.example .env");
  assert.equal(envFileCommand("Rename the .env.sample file to .env"), "cp .env.sample .env");
  assert.equal(envFileCommand("duplicate env.example as `.env`"), "cp env.example .env");
  assert.equal(envFileCommand("Copy `.env` to `.env`"), null);
  assert.equal(envFileCommand("Copy `.env.example` to `.env.local`"), null);
  assert.equal(envFileCommand(md("```", "copy .env.example to .env", "```")), null, "only in the text");
  assert.equal(envFileCommand("No settings needed."), null);
});
