// Seen on sensor-data-pipeline (22 Dec): an ASCII architecture diagram in a code block with no language tag was read
// as 21 setup commands, so the new hire's script died on "[Sensor Simulator] --POST readings-->" before any command.
import test from "node:test";
import assert from "node:assert/strict";
import { extractSetupScript } from "../src/readme.js";

const readme = [
  "# Sensor data pipeline",
  "",
  "```",
  "[Sensor Simulator]  --POST readings-->  [Ingestion API (FastAPI, EC2/Docker)]",
  "        |",
  "        v",
  "[RDS Postgres: raw_readings]",
  "   /                        \\",
  "```",
  "",
  "## Setup",
  "",
  "```",
  "pip install -r requirements.txt",
  "$ uvicorn app.main:app --reload",
  "```",
  "",
  "```bash",
  "[Ingestion API] --> [Postgres]",
  "cp .env.example .env",
  "```",
].join("\n");

test("diagram lines are never commands; untagged blocks keep only known commands", () => {
  const { steps } = extractSetupScript(readme);
  const cmds = steps.map((s: any) => s.command);
  assert.ok(cmds.includes("pip install -r requirements.txt"), cmds.join(" | "));
  assert.ok(cmds.some((c: string) => c.startsWith("uvicorn app.main:app")), cmds.join(" | "));
  assert.ok(cmds.includes("cp .env.example .env"), cmds.join(" | "));
  assert.ok(!cmds.some((c: string) => /Sensor|-->|^\||^v$|RDS|\[/.test(c)), `no diagram lines: ${cmds.join(" | ")}`);
});

test("a Windows line keeps its venv creation, and Windows copy becomes cp (sensor-data-pipeline's README)", () => {
  const { steps, findings } = extractSetupScript([
    "```bash",
    "python -m venv .venv && .venv\\Scripts\\activate   # Windows",
    "pip install -r requirements.txt",
    "copy .env.example .env                            # then edit DATABASE_URL",
    "```",
  ].join("\n"));
  const cmds = steps.map((s: any) => s.command);
  assert.ok(cmds[0].startsWith("python -m venv .venv && . .venv/bin/activate"), cmds[0]);
  assert.ok(cmds.some((c: string) => c.startsWith("cp .env.example .env")), cmds.join(" | "));
  assert.ok(findings.some((f: any) => f.kind === "windows-only"));
});
