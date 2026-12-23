// The plan as a bash script: how each kind of command is written, and what happens when a real shell runs it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { failedStep, toShellScript } from "../src/readme/script.js";
import type { Step } from "../src/readme/types.js";

const step = (n: number, command: string, over: Partial<Step> = {}): Step => ({ n, command, source: "readme", kind: "setup", ...over });
const server = { kind: "run" as const, server: true }, script = { kind: "run" as const, server: false };
const written = (command: string) => toShellScript([step(1, command)]).split("\n").at(-1);

test("a setup command gets a time limit; what changes the shell itself, or has a setting in front, is written so that it still works", () => {
  assert.equal(toShellScript([step(1, "pip install flask"), step(2, "pytest", { kind: "test" })]).split("\n").filter(Boolean).join("\n"), 'set -e\necho "::step 1::"\ntimeout 900 pip install flask\necho "::step 2::"\ntimeout 900 pytest');
  for (const same of ["cd web", ". .venv/bin/activate", "source .venv/bin/activate", "export APP_KEY=x", "unset APP_KEY", "alias py=python3", "set -a"]) assert.equal(written(same), same);
  for (const [command, line] of [
    ["FLASK_APP=app.py flask db upgrade", "timeout 900 env FLASK_APP=app.py flask db upgrade"],
    ["sudo npm install -g yarn", "timeout 900 npm install -g yarn"],
    ["sudo -E -H pip install . && sudo make install", "timeout 900 pip install . && make install"],
    ["cdk deploy --all", "timeout 900 cdk deploy --all"],
    ["npm run build -- --mode=production", "timeout 900 npm run build -- --mode=production"],
  ]) assert.equal(written(command), line);
});

test("apt gets its package lists and nobody to ask; tools the README wants come first; and only then", () => {
  const apt = toShellScript([step(1, "sudo apt-get install -y libpq-dev")]);
  for (const part of ["export DEBIAN_FRONTEND=noninteractive", 'APT::Get::Assume-Yes "true";', "/etc/apt/apt.conf.d/99night-hire", "timeout 300 apt-get update -qq || true"]) assert.ok(apt.includes(part), part);
  assert.ok(apt.indexOf("apt-get update") < apt.indexOf("::step 1::"));
  const uv = toShellScript([step(1, "uv sync")], ["pip install -q uv", "npm install -g pnpm"]);
  assert.match(uv, /echo "::step 0::"\ntimeout 900 pip install -q uv\ntimeout 900 npm install -g pnpm\necho "::step 1::"/);
  for (const absent of ["apt", "nh_ports", "/tmp/nh-run.log"]) assert.ok(!uv.includes(absent), absent);
});

test("the step it stopped at is the last one that began", () => {
  assert.deepEqual([failedStep("::step 0::\n::step 1::\nx\n::step 12::\nboom"), failedStep("nothing")], [12, 0]);
});

// The script looks at every port of the machine and writes to /tmp, so this runs in turns with other copies of the repository.
const TURNS = fs.existsSync("/usr/bin/flock") ? ["/usr/bin/flock", "-o", "/tmp/night-hire-port-tests.lock", "bash"] : ["bash"];
const linux = { skip: process.platform === "linux" ? false : "the script runs in Linux containers" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nh-script-"));
const PORT = 30_000 + (process.pid % 10_000);
const run = (...steps: Step[]) => spawnSync(TURNS[0], [...TURNS.slice(1), "-c", toShellScript(steps)], { cwd: dir, encoding: "utf8", timeout: 100_000, env: { ...process.env, NH_SERVER_WAIT: "4", NH_SCRIPT_WAIT: "2" } });
const alive = (name: string) => spawnSync("pgrep", ["-f", path.join(dir, name)], { encoding: "utf8" }).stdout.trim() !== "";
const program = (name: string, text: string) => { fs.writeFileSync(path.join(dir, name), text); return `python3 ${path.join(dir, name)}`; };
test.after(() => { spawnSync("pkill", ["-9", "-f", dir]); });

test("a folder and a setting last until the next step, and the first failing step ends it all", linux, () => {
  const r = run(step(1, "mkdir -p web"), step(2, "cd web"), step(3, "export GREETING=hello"), step(4, 'bash -c "echo $GREETING from $(basename $PWD)"'), step(5, "ls no-such-file"), step(6, "echo never"));
  assert.match(r.stdout, /hello from web/);
  assert.equal(failedStep(r.stdout), 5);
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /never/);
});

test("a server that opens a port is ready and gets stopped, and the step after it still runs", linux, () => {
  const app = program("server.py", `import http.server\nprint("listening soon", flush=True)\nhttp.server.HTTPServer(("127.0.0.1", ${PORT}), http.server.SimpleHTTPRequestHandler).serve_forever()\n`);
  const r = run(step(1, app, server), step(2, "echo after the server", { kind: "test" }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`::ready:: the app answered on port ${PORT}\\n`));
  assert.match(r.stdout, /listening soon[^]*::step 2::\nafter the server/, "the end of its output, then the next step");
  assert.ok(!alive("server.py"), "nothing keeps running");
});

test("a server that crashes ends with its own exit code and the end of its output", linux, () => {
  const r = run(step(1, "echo ok"), step(2, program("crash.py", 'import sys\nfor i in range(100): print(f"line {i};")\nsys.exit(7)\n'), server));
  assert.equal(r.status, 7);
  assert.match(r.stdout, /::step 2:: exited 7/);
  assert.ok(r.stdout.includes("line 99;") && r.stdout.includes("line 40;") && !r.stdout.includes("line 39;"), "60 lines");
});

test("a port that was open before is no answer: a server that never listens fails when its time is up", linux, () => {
  const before = spawn("python3", ["-m", "http.server", `${PORT + 1}`, "--bind", "127.0.0.1", "--directory", dir], { stdio: "ignore" });
  spawnSync("sleep", ["1"]);
  const r = run(step(3, program("hang.py", 'import time\nprint("still thinking", flush=True)\ntime.sleep(600)\n'), server));
  before.kill("SIGKILL");
  assert.equal(r.status, 97, r.stdout + r.stderr);
  assert.match(r.stdout, /::step 3:: the app never started listening \(waited 4 s\)/);
  assert.match(r.stdout, /still thinking/);
});

test("a script may finish, or still be running when its time is up", linux, () => {
  const done = run(step(1, program("done.py", 'print("all done")\n'), script), step(2, "echo next"));
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.match(done.stdout, /::ready:: finished\n[^]*all done[^]*::step 2::\nnext/);
  const long = run(step(1, program("long.py", 'import time\nprint("working", flush=True)\ntime.sleep(600)\n'), script), step(2, "echo next"));
  assert.equal(long.status, 0, long.stdout + long.stderr);
  assert.match(long.stdout, /::ready:: still running after 2 s\n[^]*working[^]*::step 2::\nnext/);
  assert.ok(!alive("long.py"));
});
