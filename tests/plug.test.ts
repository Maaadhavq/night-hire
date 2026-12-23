// Pull the plug for real: the night runs as a program of its own and is killed with SIGKILL.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runPlug } from "../src/plug.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-plug-"));
const cli = (...args: string[]) => [process.execPath, ["--import", "tsx", "src/cli.ts", ...args]] as const;
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

test("plug: two real kills in the middle of a setup, and nothing that was finished is done again", async () => {
  const lines: string[] = [];
  const proof = await runPlug({ setupMs: 300, dir: path.join(tmp, "auto"), print: (l: string) => lines.push(l) });
  const out = lines.join("\n");
  assert.deepEqual({ kills: proof.kills, restarts: proof.restarts, resumed: proof.resumed, checks: proof.checks, steps: proof.steps, repeated: proof.repeated }, { kills: 2, restarts: 2, resumed: 2, checks: 6, steps: 30, repeated: [] });
  assert.equal(count(out, />>> kill -9 \d+/g), 2);
  assert.equal(count(out, / 1\/5 clone/g), 6, "each of the six checks clones once");
  assert.match(out, /RESUME\s+old-pins|RESUME\s+tidy-notes|RESUME\s+weather-page/);
  assert.match(out, /2 planned kills, 2 restarts, 2 checks went on at the step that was cut off\./);
  assert.match(out, /Finished work that ran again: none\./);
  assert.match(out, /The log is complete: each of its \d+ events carries the hash of the one before\./);
});

test("plug --by-hand: the person kills it, types the same command again, and the night goes on", async () => {
  const dir = path.join(tmp, "by-hand"), [node, args] = cli("plug", "--by-hand", "--dir", dir, "--setup-ms", "300");
  const child = spawn(node, args, { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((res) => child.stdout.on("data", (d) => { if (String(d).includes("3/5 plan")) res(); }));
  await new Promise((res) => setTimeout(res, 150)); // now it is in the middle of the setup
  child.kill("SIGKILL");
  await new Promise((res) => child.on("close", res));
  const again = spawnSync(node, args, { cwd: root, encoding: "utf8", timeout: 60_000 });
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /RESTART\s+picked up night-/);
  assert.match(again.stdout, /0 planned kills, 1 restart, 1 check went on at the step that was cut off\.\n6 checks with 30 steps\. Finished work that ran again: none\./);

  // The same proof for any night on disk.
  const env = { ...process.env, NIGHT_HIRE_RUNS_DIR: path.join(dir, "runs"), NIGHT_HIRE_WORK_DIR: path.join(dir, "work") };
  const proof = spawnSync(...cli("proof"), { cwd: root, encoding: "utf8", env, timeout: 60_000 });
  assert.match(proof.stdout, /Finished work that ran again: none\.\nnight-\d{8}-\d{4}: hash chain intact \(\d+ events\)/);
  const letter = spawnSync(...cli("report"), { cwd: root, encoding: "utf8", env, timeout: 60_000 });
  assert.match(letter.stdout, /old-pins/);
});

test("the command line says what it can do, and that there is no night yet", () => {
  const env = { ...process.env, NIGHT_HIRE_WORK_DIR: path.join(tmp, "empty") };
  const help = spawnSync(...cli("help"), { cwd: root, encoding: "utf8", env, timeout: 60_000 });
  for (const name of ["shift", "report", "proof", "verify", "plug", "note"]) assert.match(help.stdout, new RegExp(`^  ${name} `, "m"));
  const none = spawnSync(...cli("report"), { cwd: root, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /There is no night yet/);
  const typo = spawnSync(...cli("proof", "--night", "night-20991231-0000"), { cwd: root, encoding: "utf8", env, timeout: 60_000 });
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /There is no night night-20991231-0000 in /);
});
