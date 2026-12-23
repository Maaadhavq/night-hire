// The night of 23 December had one fault in its log: two programs wrote in the same millisecond, and both named the same
// event as the one before them. One writer at a time, and a check that says exactly what it found.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chainWords, openNightLog, verifyChain } from "../src/log.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const newRuns = () => fs.mkdtempSync(path.join(os.tmpdir(), "nh-log-"));
const files = (runs: string) => ({ events: path.join(runs, "n", "events.jsonl"), log: path.join(runs, "n", "night-shift.log"), lock: path.join(runs, "n", "events.lock") });
const linesOf = (file: string) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const program = (code: string, ...args: string[]) => new Promise<number | null>((done) => spawn(process.execPath, ["--import", "tsx", "-e", code, ...args], { cwd: root, stdio: "inherit" }).on("close", done));

test("four programs write at the same time: one chain, and no event is lost", async () => {
  const runs = newRuns(), f = files(runs);
  const code = `import(${JSON.stringify(pathToFileURL(path.join(root, "src", "log.ts")).href)}).then(({ openNightLog }) => {
    const [, runs, name, start] = process.argv, log = openNightLog("n", runs);
    while (Date.now() < Number(start)) { /* all at once */ }
    for (let i = 1; i <= 25; i++) log.event("STEP", name, "1/5", "event " + i);
  })`;
  const start = String(Date.now() + 2_000);
  assert.deepEqual(await Promise.all(["a", "b", "c", "d"].map((name) => program(code, runs, name, start))), [0, 0, 0, 0]);
  assert.deepEqual(verifyChain(f.events), { ok: true, lines: 100, forks: [] });
  const events = linesOf(f.events).map((l) => JSON.parse(l));
  assert.deepEqual(events.map((e) => e.seq), Array.from({ length: 100 }, (_, i) => i + 1));
  for (const name of ["a", "b", "c", "d"]) assert.deepEqual(events.filter((e) => e.repo === name).map((e) => e.msg), Array.from({ length: 25 }, (_, i) => `event ${i + 1}`));
  assert.equal(linesOf(f.log).length, 100);
  assert.ok(!fs.existsSync(f.lock), "the lock is gone");
});

test("two open logs of one night take turns: each event follows the one that is really last", () => {
  const runs = newRuns(), one = openNightLog("n", runs), two = openNightLog("n", runs);
  one.event("START", null, null, "started n");
  two.event("CHAOS", null, null, "planned kill -9 #1");
  one.event("STEP", "me/app", "1/5", "clone: abc1234", { sha: "abc1234" });
  assert.deepEqual(verifyChain(files(runs).events), { ok: true, lines: 3, forks: [] });
  assert.match(linesOf(files(runs).log)[2], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d IST  STEP      me\/app {20}1\/5         clone: abc1234$/);
  const event = JSON.parse(linesOf(files(runs).events)[2]);
  assert.deepEqual([event.seq, event.kind, event.repo, event.step, event.msg, event.data], [3, "STEP", "me/app", "1/5", "clone: abc1234", { sha: "abc1234" }]);
});

test("a lock whose program was killed is taken over; one that is in use is waited for", async () => {
  const runs = newRuns(), f = files(runs), log = openNightLog("n", runs);
  fs.writeFileSync(f.lock, "999999999");
  let t = Date.now();
  log.event("STEP", "app", "1/5", "after a kill");
  assert.ok(Date.now() - t < 2_000);
  // After a power cut the number in an old lock can belong to a program that has nothing to do with the crew.
  fs.writeFileSync(f.lock, String(process.ppid));
  fs.utimesSync(f.lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  t = Date.now();
  log.event("STEP", "app", "2/5", "after a power cut");
  assert.ok(Date.now() - t < 2_000);
  const holder = program(`require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => require("node:fs").rmSync(process.argv[1]), 700)`, f.lock);
  while (!fs.existsSync(f.lock)) await new Promise((r) => setTimeout(r, 10));
  t = Date.now();
  log.event("STEP", "app", "3/5", "waited");
  assert.ok(Date.now() - t >= 300, "it waited for the other program");
  await holder;
  assert.deepEqual(verifyChain(f.events), { ok: true, lines: 3, forks: [] });
});

test("a line that a kill cut off is taken out, and the log says so", () => {
  const runs = newRuns(), f = files(runs);
  openNightLog("n", runs).event("STEP", "app", "1/5", "clone: abc1234");
  fs.appendFileSync(f.events, '{"seq":2,"ts":');
  fs.appendFileSync(f.log, "2026-12-23 04:05:24 IST  ST");
  openNightLog("n", runs).event("RESTART", null, null, "picked up n");
  const events = linesOf(f.events).map((l) => JSON.parse(l));
  assert.deepEqual(events.map((e) => [e.seq, e.kind]), [[1, "STEP"], [2, "REPAIR"], [3, "RESTART"]]);
  assert.match(events[1].msg, /^took out a line that was cut off \(14 characters\)$/);
  assert.match(linesOf(f.log).at(-1) ?? "", /RESTART .* picked up n$/);
  assert.equal(verifyChain(f.events).ok, true);
});

test("half a line is cut off without writing the log again: a kill at that moment would lose the night", (t) => {
  const runs = newRuns(), f = files(runs);
  openNightLog("n", runs).event("STEP", "app", "1/5", "clone: abc1234, Ünïcödé");
  fs.appendFileSync(f.events, '{"seq":2,"msg":"ü');
  const write = t.mock.method(fs, "writeFileSync");
  openNightLog("n", runs).event("RESTART", null, null, "picked up n");
  const again = write.mock.calls.filter((c) => String(c.arguments[0]).endsWith("events.jsonl") && (c.arguments[2] as { flag?: string } | undefined)?.flag !== "a");
  assert.equal(again.length, 0, "events.jsonl was written again from the beginning");
  assert.deepEqual(verifyChain(f.events), { ok: true, lines: 3, forks: [] });
});

test("the check tells a fork, two lines written in the same moment, from a line that was changed", () => {
  const runs = newRuns(), f = files(runs), log = openNightLog("n", runs);
  for (const n of [1, 2, 3, 4]) log.event("STEP", "app", `${n}/5`, `step ${n}`);
  const lines = linesOf(f.events), hash = (l: string) => crypto.createHash("sha256").update(l).digest("hex");
  assert.equal(chainWords(verifyChain(f.events)), "hash chain intact (4 events)");

  // Event 4 as another program would have written it at the same moment as event 3.
  const twin = JSON.stringify({ ...JSON.parse(lines[3]), seq: 3, prev: JSON.parse(lines[2]).prev });
  const after = JSON.stringify({ ...JSON.parse(lines[3]), seq: 4, prev: hash(twin) });
  fs.writeFileSync(f.events, `${[...lines.slice(0, 3), twin, after].join("\n")}\n`);
  assert.deepEqual(verifyChain(f.events), { ok: true, lines: 5, forks: [4] });
  assert.equal(chainWords(verifyChain(f.events)), "hash chain intact (5 events), but for one fork: events 3 and 4 were written in the same moment by two programs, and both carry the hash of event 2, so no later event vouches for event 3");

  fs.writeFileSync(f.events, `${[lines[0], lines[1].replace("step 2", "step two"), ...lines.slice(2)].join("\n")}\n`);
  assert.deepEqual(verifyChain(f.events), { ok: false, lines: 4, forks: [], brokenAt: 3 });
  assert.equal(chainWords(verifyChain(f.events)), "hash chain BROKEN at event 3: the event before it was changed or is missing");
  fs.writeFileSync(f.events, `${[lines[0], lines[2], lines[3]].join("\n")}\n`);
  assert.equal(verifyChain(f.events).brokenAt, 2);
  assert.deepEqual(verifyChain(path.join(runs, "no-such-file")), { ok: false, lines: 0, forks: [], brokenAt: 1 });
});
