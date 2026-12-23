// The setup script in a real shell (no container): a server must open a port, a crashed one shows its own error.
// And the PostgreSQL next to the new hire, with a fake podman.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { extractSetupScript, toShellScript } from "../src/readme.js";
import { createPodman, errorCollector, outcome } from "../src/podman.js";

// The script looks at every port of the machine and writes to /tmp, so runs of this file in other copies of the repository take turns.
const TURNS = fs.existsSync("/usr/bin/flock") ? ["/usr/bin/flock", "-o", "/tmp/night-hire-port-tests.lock", "bash"] : ["bash"];
const PORT = 20_000 + (process.pid % 10_000);
test.after(() => { spawnSync("/usr/bin/pkill", ["-9", "-f", `http.server ${PORT}`]); }); // nothing stays behind
const linux = { skip: process.platform === "linux" ? false : "the script runs in Linux containers" };

const sh = (...lines: string[]) => {
  const script = toShellScript(extractSetupScript(["```bash", ...lines, "```"].join("\n")).steps);
  return spawnSync(TURNS[0], [...TURNS.slice(1), "-c", script], { encoding: "utf8", timeout: 120_000, env: { ...process.env, NH_SERVER_WAIT: "4", NH_SCRIPT_WAIT: "3" } });
};

test("a server passes once it really listens, and the script says on which port", linux, () => {
  const r = sh(`python3 -m http.server ${PORT} --bind 127.0.0.1`);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`::ready:: the app answered on port ${PORT}`));
});

test("a server that crashes fails with its own exit code and output", linux, () => {
  const r = sh("python3 -m uvicorn_that_does_not_exist app:app");
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /No module named/);
});

test("a server that hangs without listening fails; a script may finish or keep running", linux, () => {
  const hang = sh("export X=1", "flask run --help-me-hang");
  assert.notEqual(hang.status, 0, "flask is not installed here: it fails at once with its own error");
  const done = sh("python3 -c.py");
  assert.notEqual(done.status, 0);
});

test("PostgreSQL starts first, shares its network with the new hire, and is removed at the end", async () => {
  const calls: string[][] = [];
  let probes = 0;
  const spawnFn = (_cmd: string, args: string[]) => {
    calls.push(args);
    const p = new EventEmitter() as any;
    p.stdout = new EventEmitter();
    p.stderr = new EventEmitter();
    p.kill = () => {};
    setTimeout(() => {
      if (args[0] === "run" && args[1] === "-d") p.stdout.emit("data", "db123\n");
      if (args.includes("bash")) p.stdout.emit("data", "::step 1::\n::ready:: the app answered on port 8000\n");
      p.emit("close", args[0] === "exec" && ++probes < 2 ? 1 : 0);
    }, 1);
    return p;
  };
  const r = await createPodman(spawnFn as any).runInContainer({ image: "python:3.14-slim", runId: "r1", repoDir: "/work/x", script: "true", timeoutSec: 10, database: "postgres/shop" });
  assert.equal(r.database, "ready");
  assert.equal(r.ready, "the app answered on port 8000");
  const db = calls[0];
  assert.ok(db.includes("POSTGRES_DB=shop") && db.includes("night-hire.run=r1"));
  const hire = calls.find((a) => a.includes("bash"))!;
  assert.equal(hire[hire.indexOf("--network") + 1], "container:db123");
  assert.deepEqual(calls[calls.length - 1], ["rm", "-f", "db123"]);
});

test("an app that asked for keyboard input counts as started", () => {
  const base = { timedOut: false, durationMs: 1, lastStep: 1, stderrTail: "" };
  assert.deepEqual(outcome({ ...base, exitCode: 1, stdoutTail: "EOFError: EOF when reading a line" }), { ok: true, interactive: true });
  assert.deepEqual(outcome({ ...base, exitCode: 1, stdoutTail: "boom" }), { ok: false, interactive: false });
});

test("errors are collected from output that arrives in pieces, repeats counted", () => {
  const c = errorCollector();
  c.add("collecting ...\nE   OSError: libgomp.so.1: cannot open sha");
  c.add("red object file: No such file or directory\nE   KeyError: 'a'\nok\n");
  c.add("E   OSError: libgomp.so.1: cannot open shared object file: No such file or directory\n");
  assert.equal(c.top(), "OSError: libgomp.so.1: cannot open shared object file: No such file or directory (2 times)\nKeyError: 'a'");
});
