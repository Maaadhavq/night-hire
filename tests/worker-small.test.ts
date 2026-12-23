// The Fixer's Tirion on a small free model: our own short instructions, few tools, nothing the model refuses.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tirionArgs } from "../src/fix/tirion-args.js";
import { fixModels } from "../src/fix/models.js";
import { runTirionFix } from "../src/worker.js";

const TOOLS = ["read_slice", "grep", "glob", "apply_patch", "write_file"];
const args = (model: string, more: { resume?: string } = {}) => tirionArgs({ worktreeDir: "/w", task: "Fix it.", model, ...more });
const all = (a: string[], name: string) => a.flatMap((x, i) => (x === name ? [a[i + 1]] : []));

test("a Gemini model works as before", () => {
  const a = args("gemini-3.5-flash-lite");
  assert.deepEqual(all(a, "--build-provider-profile"), ["google"]);
  assert.deepEqual(all(a, "--build-base-model"), ["gemini-3.5-flash-lite"]);
  assert.deepEqual(all(a, "--reasoning-effort"), ["low"]);
  for (const name of ["--instructions-file", "--allow-tool", "--max-output-tokens"]) assert.ok(!a.includes(name), name);
});

test("Gemma gets our short instructions and five tools, and no reasoning effort", () => {
  const a = args("gemma-4-31b-it");
  assert.deepEqual(all(a, "--build-provider-profile"), ["google"]);
  assert.deepEqual(all(a, "--build-base-model"), ["gemma-4-31b-it"]);
  assert.ok(!a.includes("--reasoning-effort"));
  assert.deepEqual(all(a, "--allow-tool").sort(), [...TOOLS].sort());
  const [file] = all(a, "--instructions-file");
  assert.ok(path.isAbsolute(file) && fs.readFileSync(file, "utf8").length > 200, `the instructions are at ${file}`);
  assert.ok(!a.includes("--max-output-tokens"));
});

test("a model on this computer is named with its provider", () => {
  const a = args("ollama/hf.co/some/model:latest");
  assert.deepEqual(all(a, "--build-provider-profile"), ["ollama"]);
  assert.deepEqual(all(a, "--build-base-model"), ["hf.co/some/model:latest"], "only the first / separates");
  assert.deepEqual(all(a, "--max-output-tokens"), ["2500"]);
  assert.deepEqual(all(a, "--allow-tool").sort(), [...TOOLS].sort());
  assert.deepEqual(all(a, "--reasoning-effort"), ["off"]);
});

test("every model works under the same rules, in the project's folder", () => {
  for (const model of ["gemini-3.1-flash-lite", "gemma-4-26b-a4b-it", "ollama/qwen3-8b-16k:latest"]) {
    const a = args(model);
    assert.deepEqual(all(a, "--prompt-permission-mode"), ["fail-on-ask"], model);
    assert.ok(a.includes("--no-subagents"), model);
    assert.deepEqual(all(a, "-C"), ["/w"], model);
    assert.deepEqual(all(a, "--prompt"), ["Fix it."], model);
    assert.deepEqual(all(a, "--mode"), ["build"], model);
  }
});

test("a session that a limit stopped goes on", () => {
  const a = args("gemma-4-26b-a4b-it", { resume: "sess_7" });
  assert.deepEqual(all(a, "--resume"), ["sess_7"]);
  assert.ok(!a.includes("--mode"));
});

test("the last model of the night has a free quota of its own", () => {
  delete process.env.NIGHT_HIRE_FIX_MODELS;
  assert.equal(fixModels().at(-1), "gemma-4-26b-a4b-it");
  assert.ok(fixModels().length > 1);
});

test("the worker starts Tirion with these arguments", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nh-args-")), work = path.join(dir, "work"), said = path.join(dir, "args.json");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(dir, "tirion.cjs"), `require("fs").writeFileSync(${JSON.stringify(said)}, JSON.stringify(process.argv.slice(2))); console.log("tirion: session sess_1");`);
  const o = { worktreeDir: work, task: "Fix it.", model: "laptop/qwen3-8b-16k:latest" };
  await runTirionFix({ ...o, timeoutSec: 20, command: `${process.execPath} ${path.join(dir, "tirion.cjs")}` });
  assert.deepEqual(JSON.parse(fs.readFileSync(said, "utf8")), tirionArgs(o));
});
