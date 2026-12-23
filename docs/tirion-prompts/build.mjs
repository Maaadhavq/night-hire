#!/usr/bin/env node
// Hands the task files in this folder to Tirion, one at a time, and checks what it built: types, the task's own tests, then
// all tests. Red: the same Tirion session gets the output back. Green: one commit with the session's id. It only touches the
// files a task names. Written by Claude Code; it holds no product code.
//
//   node docs/tirion-prompts/build.mjs tasks-a.json [--from 22] [--only 22] [--hint "…"] [--model gemini-3.1-flash-lite]
//   node docs/tirion-prompts/build.mjs sonarqube --pr 5 [--dry]     what SonarQube found on a pull request, as a task for Tirion
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const REPO = process.cwd();
const INBOX = process.env.NH_INBOX ?? path.join(REPO, "docs", "tirion-prompts"); // tasks, and tests that are not in the repo yet
const TESTS_FROM = process.env.NH_TESTS ?? path.join(REPO, "tests");
const MODELS = (process.env.NH_BUILD_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite").split(",");
/** Better models with few free requests a day: they start the hard tasks ("strong"), and take over any task that is still red after three rounds. */
const STRONG = (process.env.NH_BUILD_STRONG ?? "gemini-4-hydrogen,gemini-3.6-flash,gemini-3.5-flash").split(",").filter(Boolean);
const EFFORT = process.env.NH_BUILD_EFFORT ?? "medium";
const ROUNDS = Number(process.env.NH_BUILD_ROUNDS ?? 6);
const SECOND = Number(process.env.NH_BUILD_SECOND_MS ?? 1000); // the rehearsal makes waiting short
/** Small sessions: our own short instructions, only the tools a step needs, and one file or one correction per session. A request then has
 *  4,000 to 12,000 tokens instead of 30,000: that fits the free limit of Gemma (16,000 a minute), and a part needs few requests. */
const SMALL = process.env.NH_BUILD_SMALL === "1";
/** In small sessions: better models that write the new files, as long as they have free requests. MODELS then make the corrections. */
const WRITERS = (process.env.NH_BUILD_WRITERS ?? "").split(",").filter(Boolean);
const trackFile = process.argv[2];
const work = path.join(os.homedir(), ".night-hire", "build", path.basename(REPO));
fs.mkdirSync(work, { recursive: true });

function say(text) {
  const time = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(11, 19);
  const line = `${time} ${text}`;
  console.log(line);
  fs.appendFileSync(path.join(work, "build.log"), `${line}\n`);
}
const sleep = (seconds) => new Promise((done) => setTimeout(done, seconds * SECOND));
const GIT = ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"].find((f) => fs.existsSync(f)) ?? "git";
const git = (...args) => { const r = spawnSync(GIT, args, { cwd: REPO, encoding: "utf8" }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; };
function commit(paths, subject, body) {
  git("add", "-A", "--", ...paths);
  if (git("diff", "--cached", "--quiet").code === 0) return false;
  const r = git("commit", "-q", "-m", subject, "-m", body);
  if (r.code !== 0) throw new Error(`commit failed: ${r.out}`);
  return true;
}
/** Runs a program and keeps the end of everything it prints. `live` hears every line at once. After `idle` seconds without a word it is stopped. */
const run = (cmd, args, seconds, live, idle = seconds) => new Promise((done) => {
  const child = spawn(cmd, args, { cwd: REPO, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let out = "", rest = "", quiet;
  const stop = (why) => { out += `\n(stopped: ${why})`; try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } };
  const listen = (d) => { clearTimeout(quiet); quiet = setTimeout(stop, (/at capacity/.test(d) ? Math.min(idle, 80) : idle) * 1000, "no answer"); }; // Tirion may hang after a busy model's answer
  listen("");
  const keep = (d) => {
    listen(String(d));
    out = (out + d).slice(-400_000);
    if (!live) return;
    const lines = (rest + d).split("\n");
    rest = lines.pop();
    for (const line of lines) live(line);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const timer = setTimeout(stop, seconds * 1000, "out of time");
  const end = (code, more = "") => { clearTimeout(timer); clearTimeout(quiet); done({ code: code ?? 1, out: out + more }); };
  child.on("close", (code) => end(code));
  child.on("error", (e) => end(1, String(e)));
});

// ---------------------------------------------------------------- the task

const testPath = (t) => path.join("tests", t);
const done = () => git("log", "--format=%s", "-300").out.split("\n");
/** Puts the task and its tests into the repo, as a commit of their own: the tests are red until Tirion has done its part. */
function bring(task) {
  /** Copies what is in a file or folder, not its mode: files from a Windows folder would arrive as programs. */
  const copy = (from, to) => {
    const there = path.join(REPO, to);
    if (path.resolve(from) === path.resolve(there)) return;
    if (fs.statSync(from).isDirectory()) return fs.readdirSync(from).forEach((f) => copy(path.join(from, f), path.join(to, f)));
    fs.mkdirSync(path.dirname(there), { recursive: true });
    fs.writeFileSync(there, fs.readFileSync(from));
  };
  const spec = path.join("docs", "tirion-prompts", task.spec);
  copy(path.join(INBOX, task.spec), spec);
  for (const t of [...task.tests, ...(task.brings ?? [])]) copy(path.join(TESTS_FROM, t), testPath(t));
  for (const [from, to] of Object.entries(task.files ?? {})) copy(path.join(INBOX, from), to);
  const subject = `Task ${task.id} for Tirion, with its tests: ${task.what}`;
  const removes = (done().includes(subject) ? [] : task.removes ?? []).filter((f) => fs.existsSync(path.join(REPO, f))); // Tirion writes these from the task, not from the old version
  for (const f of removes) fs.rmSync(path.join(REPO, f));
  const paths = [spec, ...[...task.tests, ...(task.brings ?? [])].map(testPath), ...Object.values(task.files ?? {}), ...removes];
  if (commit(paths, subject, `Written by Claude Code. The tests fail until Tirion has built this.${removes.length ? `\nTakes out the old ${removes.join(", ")}.` : ""}`)) say(`${task.id} task and tests committed`);
}
/** A file of this folder, or, when it isn't there yet, the one that another build folder has finished already. */
const whereIs = (file) => [REPO, ...(process.env.NH_ALSO ?? "").split(":").filter(Boolean)].map((at) => path.join(at, file)).find((f) => fs.existsSync(f)) ?? path.join(REPO, file);
/** A file without its bodies: what it exports, with the comment above each. Enough to use it, and short. */
function exportsOf(file) {
  const lines = fs.readFileSync(whereIs(file), "utf8").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("export ")) continue;
    if (/^(\/\/|\/\*\*.*\*\/)/.test(lines[i - 1] ?? "")) out.push(lines[i - 1]);
    const block = /^export (interface|type|class|enum)\b/.test(lines[i]) && !/[;}]\s*$/.test(lines[i]);
    if (block) while (i < lines.length && !/^\}|;\s*$/.test(lines[i]) || /^\s/.test(lines[i] ?? "")) out.push(lines[i++]);
    const head = lines[i]?.trimEnd() ?? "";
    out.push(!block && head.endsWith("{") ? `${head.slice(0, 400)} … }` : head.slice(0, 400));
  }
  return out.join("\n");
}
/** Types and tests of one task in one command, so that they cost one request. */
const oneCheck = (task) => `npx tsc -p . --noEmit; node --import tsx --test ${(task.tests.length ? task.tests : ["*.test.ts"]).map(testPath).join(" ")}`;
/** None of the task's files is there yet: the first turn only writes them, and the build script runs the types and the tests. */
const isNew = (task) => !task.edits && task.writes.every((f) => !fs.existsSync(path.join(REPO, f)));
function promptFor(task, hint) {
  const files = [...(task.reads ?? []), ...task.tests.map(testPath), ...(task.brings ?? []).filter((b) => b.endsWith(".ts")).map(testPath)];
  const block = (title, text) => `### ${title}\n\`\`\`\n${text.trimEnd()}\n\`\`\``;
  const shown = [...files.map((f) => block(f, fs.readFileSync(whereIs(f), "utf8"))), ...(task.api ?? []).map((f) => block(`${f} (only what it exports)`, exportsOf(f)))];
  return [
    fs.readFileSync(path.join(REPO, "docs", "tirion-prompts", task.spec), "utf8").trim(),
    `Files you write: ${task.writes.join(", ")}`,
    `How to work: ${task.edits ? "change only what the task names, with small edits (apply_patch)" : "write each file whole, in one go"}. ${isNew(task) ? "The build script runs the types and the tests after you." : "Then run the types and the tests of this task, and correct what fails. Don't run the other tests: the build script does that after you."} The rules for this repository are in AGENTS.md. The files you need are below, so don't search for them; read others only when something is missing.`,
    ...(hint ? [`A hint from the reviewer: ${hint}`] : []),
    "## Files you need",
    ...shown,
    // A small model follows the end of a long message best. Every answer of the model is one of its free requests of the day, and sends all of this again.
    `## Begin\n\nEvery answer of yours is one request, and the free requests of the day are nearly used up. ${isNew(task)
      ? `${task.writes.map((f, k) => `${k + 1}: write ${f}, complete, in an answer of its own.`).join(" ")} Then stop: the build script runs the types and the tests and comes back with what fails. The one tool for this is write_file; `
      : `Plan for about six. ${task.edits
        ? `1: read_slice of ${task.writes.join(" and ")}, because apply_patch asks for it. 2: all edits, in one answer. 3`
        : `${task.writes.map((f, k) => `${k + 1}: write ${f}, complete, in an answer of its own.`).join(" ")} ${task.writes.length + 1}`}: \`${oneCheck(task)}\`, as one command. Then correct what fails, and the same command again. Stop when it passes. No \`git status\`, no diff; `}`
      + "no answer goes into reading or searching: everything above is current and complete, and older versions in this repository differ from the task on purpose. No summary at the end.",
  ].join("\n\n");
}

// ---------------------------------------------------------------- Tirion

const usedUp = (s) => /RESOURCE_EXHAUSTED|exceeded your current quota|quota exceeded/i.test(s) && /per ?day|retry in \d+h|limit: (500|1000|1500|20)\b/i.test(s) && !/per ?minute/i.test(s);
function minuteLimit(s) {
  if (usedUp(s) || !/RESOURCE_EXHAUSTED|exceeded your current quota|rate limit|\b429\b/i.test(s)) return null;
  const m = /(?:wait|retry in) (\d{1,6})(?:\.\d{1,9})?s/i.exec(s);
  return Math.min(120, Number(m?.[1] ?? 60) + 5);
}
const busy = (s) => !/RESOURCE_EXHAUSTED/i.test(s) && /high demand|overloaded|UNAVAILABLE|server error|\b50[023]\b|stopped: no answer/i.test(s);
const clean = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/(AQ\.|AIza|github_pat_|ghp_)[\w.-]+/g, "[key]").replaceAll(os.homedir(), "~");

/** Waits until no other build folder on this computer works with this model: its free requests per minute are just enough for one session. */
async function myTurn(model) {
  const file = path.join(work, "..", `turn-${model.replace(/[^\w.-]/g, "-")}`);
  for (;;) {
    try { fs.writeFileSync(file, String(process.pid), { flag: "wx" }); return () => fs.rmSync(file, { force: true }); } catch { /* somebody has it */ }
    try { process.kill(Number(fs.readFileSync(file, "utf8")), 0); await sleep(2); } catch { fs.rmSync(file, { force: true }); } // its owner is gone
  }
}
/** "gemma-4-26b-a4b-it" is one of Google's models; "laptop/qwen3-8b-16k:latest" runs on this computer. */
const providerOf = (model) => /^([a-z_]+)\//.exec(model)?.[1] ?? "google";
const isLocal = (model) => providerOf(model) !== "google";
/** Gemma refuses this setting. The model on this computer thinks only before it writes a whole file: an exact replacement takes it 12 seconds without, 60 with it. */
function effortFor(state) {
  if (isLocal(state.model)) return process.env.NH_BUILD_THINK !== "0" && state.tools?.length === 1 ? [] : ["--reasoning-effort", "off"];
  return state.model.startsWith("gemma") ? [] : ["--reasoning-effort", EFFORT];
}
async function tirion(state, text) {
  const how = state.session ? ["--resume", state.session] : ["--mode", "build"];
  // The message holds all the files it needs. A small model would still go on reading until its requests are used up: for new files it gets the one tool that writes.
  const tools = state.tools ?? (isNew(state.task) ? ["write_file"] : ["read_slice", "write_file", "apply_patch", "shell", "read_tool_output"]);
  const small = SMALL ? ["--instructions-file", path.join(INBOX, "instructions.md")] : [];
  const began = Date.now();
  const r = await run("tirion", [...how, "--prompt", text, "--prompt-permission-mode", "fail-on-ask", "--build-provider-profile", providerOf(state.model),
    "--build-base-model", state.model.replace(/^[a-z_]+\//, ""), ...effortFor(state), ...(isLocal(state.model) ? ["--max-output-tokens", state.tools?.length === 1 ? "6000" : "2500"] : []), "--no-subagents", "--no-memory-auto-save", "--max-model-requests", String(state.requests ?? 16), ...small,
    ...tools.flatMap((t) => ["--allow-tool", t]), "-C", REPO], 2400,
    (line) => { const l = clean(line).trim(); if (/^(tool|permission|tirion): /.test(l)) console.log(`           ${l.slice(0, 160)}`); }, state.patience ?? 200);
  const out = clean(r.out);
  state.session = /sess_[a-z0-9]+/.exec(out)?.[0] ?? state.session;
  if (state.session) state.sessions.add(state.session);
  state.said += `\n===== ${new Date().toISOString()} ${state.model}\n----- to Tirion\n${text.length > 3000 ? `${text.slice(0, 3000)}\n[… ${text.length - 3000} more characters: the files named in the task]` : text}\n----- from Tirion\n${out.trim()}\n`;
  fs.writeFileSync(path.join(work, `${state.task.id}.log`), state.said);
  const calls = /\b(\d{1,5}) tool calls?/.exec(out)?.[1] ?? "?";
  say(`${state.task.id} Tirion ${r.code === 0 ? "finished" : `stopped (exit ${r.code})`} after ${Math.round((Date.now() - began) / 1000)} s, ${calls} tool calls, ${state.model}, ${state.session}`);
  return { ok: r.code === 0, tail: out.slice(-2500) };
}

/** What a session hears after a pause. A small model follows the last message, so that one names the next step. */
function goOn(task) {
  if (SMALL) return "Go on with the step the first message names.";
  const missing = task.writes.filter((f) => !git("status", "--porcelain", "-uall", "--", f).out.trim());
  if (!missing.length) return "Go on where you stopped.";
  return `Nothing is written yet: ${missing.join(" and ")}. ${task.edits ? "Your next answer reads the place to change, the one after it makes all edits" : `Your next answer writes ${missing[0]}, complete, from the task above`}. No reading, no searching, no tests before that.`;
}

/** The free models left, the next one to use first. One that is used up is taken out, one that is overloaded goes to the end. */
const order = [...new Set([arg("model") ?? MODELS[0], ...MODELS])];
const gone = new Map(); // when a model said that its free requests of the day are used up
/** Google lets a few more through now and then: in small sessions, where a file is one request, a used-up model is asked again after five minutes. */
const isGone = (m) => gone.has(m) && (!SMALL || Date.now() - gone.get(m) < 5 * 60_000);
const helpers = () => STRONG.filter((m) => !order.includes(m) && !isGone(m));
/** Fills `order` with the models that may have a free request. False: none is left for today. */
async function untilFree(task, models) {
  for (let minute = 0; minute <= (SMALL && models.length ? 60 : 0); minute++) {
    order.splice(0, order.length, ...new Set(models.filter((m) => !isGone(m))));
    if (order.length) return true;
    if (minute === 0 && SMALL) say(`${task.id} no model has a free request now: asking again in a few minutes`);
    await sleep(SMALL ? 60 : 0);
  }
  say(`${task.id} no free model is left for today`);
  return false;
}
/** A tiny question first: a model that is overloaded refuses it at once, and the real request isn't wasted. */
async function answers(model, times) {
  const body = JSON.stringify({ contents: [{ parts: [{ text: "Say yes." }] }], generationConfig: { maxOutputTokens: 8 } });
  const headers = { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" };
  for (let n = 0; n < times; n++) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const status = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(20_000) }).then((r) => r.status, () => 0);
    if (status === 200) return true;
    if (n === 0) say(`${model} doesn't answer now (${status}): asking it every 10 s`);
    await sleep(10);
  }
  return false;
}
/** Keeps one Tirion session going over limits and permission questions. False: no free model is left. */
async function work_on(state, text) {
  let said = text, waits = 0, nudges = 0, retries = 0, held = null, free = () => {};
  const mine = async () => { // kept while it waits for a limit: another session would only use up the next minute
    if (held === state.model) return;
    free();
    free = await myTurn(state.model);
    held = state.model;
  };
  const goOnWithNext = (why) => {
    say(`${state.task.id} ${state.model} ${why}; a new session goes on with ${order[0]}`);
    Object.assign(state, { model: order[0], session: null });
    said = state.textFor ? state.textFor(state.model) : `${state.prompt}\n\nAn earlier session was cut off. Files of this task that are already there are its work: read them first and go on from there.`;
  };
  try {
    for (;;) {
      await mine();
      if (SMALL && state.model.startsWith("gemma") && !(await answers(state.model, order.length > 1 ? 6 : 90))) {
        order.push(order.shift());
        goOnWithNext("doesn't answer");
        continue;
      }
      const t = await tirion(state, said);
      if (t.ok) return true;
      const wait = minuteLimit(t.tail);
      if (usedUp(t.tail)) {
        gone.set(order.shift(), Date.now());
        if (order.length === 0 && !(await untilFree(state.task, state.models ?? []))) return false;
        goOnWithNext("has used up its free quota for today");
      } else if (wait !== null && waits++ < 25) {
        say(`${state.task.id} per-minute limit: waiting ${wait} s`);
        await sleep(wait);
        said = state.session ? `The limit has passed. ${goOn(state.task)}` : said;
      } else if (/requested permission|denied under fail-on-ask/i.test(t.tail) && nudges++ < 5) {
        const what = /permission: ([^\n]+)/.exec(t.tail)?.[1] ?? "that";
        say(`${state.task.id} permission refused: ${what.slice(0, 140)}`);
        said = `Not allowed: ${what}. Stay inside this folder, without the network and without installing anything. Everything you need is in the task. ${goOn(state.task)}`;
      } else if (busy(t.tail) && ++retries < 16) {
        if ((retries % 3 === 0 || t.tail.includes("stopped: no answer")) && order.length > 1) {
          order.push(order.shift());
          goOnWithNext("stays overloaded");
          continue;
        }
        say(`${state.task.id} the model is overloaded: trying again ${SMALL ? "at once" : "in a minute"}`);
        await sleep(SMALL ? 5 : 60);
        if (SMALL && !/^tool: /m.test(t.tail)) state.session = null; // it did nothing yet: the same message again, in a new session
        said = state.session ? `The model was overloaded. ${goOn(state.task)}` : said;
      } else return true; // whatever it was, the checks below decide
    }
  } finally {
    free();
  }
}

// ---------------------------------------------------------------- the checks

/** Takes back commits that Tirion made itself, and changes to files the task doesn't name: a test, for example. */
function tidy(task, head) {
  if (git("rev-parse", "HEAD").out.trim() !== head) {
    git("reset", "-q", head);
    say(`${task.id} Tirion had made commits of its own: taken back, the files of the task stay`);
  }
  const changed = git("status", "--porcelain", "-uall").out.split("\n").filter(Boolean).map((l) => l.slice(3).replaceAll('"', "").split(" -> ").pop());
  const foreign = changed.filter((f) => !task.writes.includes(f) && !f.startsWith("node_modules") && !f.startsWith(".tirion"));
  for (const f of foreign) {
    if (git("ls-files", "--error-unmatch", "--", f).code === 0) git("checkout", "-q", "HEAD", "--", f);
    else fs.rmSync(path.join(REPO, f), { force: true });
  }
  if (foreign.length) say(`${task.id} took back changes to ${foreign.join(", ")}`);
  return foreign;
}
/** A few test files at a time. With `turn`, only one of the build folders on this computer runs its tests at once: four of them together fill its memory. */
const testRun = (files, turn) => {
  const cmd = ["timeout", "-k", "5", "300", "node", "--import", "tsx", "--test", "--test-concurrency=6", "--test-reporter=spec", ...files];
  if (turn) cmd.unshift("flock", path.join(work, "..", "tests.lock"));
  return run(cmd[0], cmd.slice(1), 1500);
};
function failures(out) {
  const at = out.indexOf("failing tests:");
  const lines = (at < 0 ? out.slice(-6000) : out.slice(at)).split("\n").filter((l) => !/^\s+at |node:internal|generatedMessage|^\s*$/.test(l)).map((l) => l.slice(0, 400));
  return lines.join("\n").slice(0, 7000);
}
/** Null when everything is green, else what is wrong, in words for Tirion. */
async function check(task) {
  const missing = task.writes.filter((f) => !fs.existsSync(path.join(REPO, f)));
  if (missing.length) return `These files are still missing: ${missing.join(", ")}. Write them.`;
  const own = task.run ?? task.tests.map(testPath);
  const [types, tests] = await Promise.all([run("npx", ["tsc", "-p", ".", "--noEmit"], 120), own.length ? testRun(own) : { code: 0, out: "" }]);
  const wrong = [];
  if (types.code !== 0) wrong.push(`\`npx tsc -p . --noEmit\` says:\n${types.out.trim().split("\n").slice(0, 40).join("\n")}`);
  if (tests.code !== 0) wrong.push(`\`node --import tsx --test ${own.join(" ")}\` fails:\n${failures(tests.out)}`);
  if (wrong.length === 0 && process.env.NH_BUILD_REHEARSAL !== "1") { // a rehearsal with a stand-in for Tirion runs them once, at its end
    const all = fs.readdirSync(path.join(REPO, "tests")).filter((f) => f.endsWith(".test.ts")).map(testPath);
    let results = await testRun(all, true);
    // Some tests watch the ports of this computer, and other build folders are at work on it: what fails has to fail again when it runs alone.
    const red = [...new Set([...results.out.matchAll(/^test at (tests\/[\w.-]+)/gm)].map((m) => m[1]))];
    if (results.code !== 0 && red.length) {
      results = await testRun(red, true);
      if (results.code === 0) say(`${task.id} ${red.join(", ")} failed once, but passes alone: another program was in its way`);
    }
    if (results.code !== 0) wrong.push(`Your task's own tests pass, but other tests in this repository fail now:\n${failures(results.out)}`);
  }
  return wrong.length ? wrong.join("\n\n") : null;
}

// ---------------------------------------------------------------- one task

const title = (task) => `Tirion: ${task.what} (task ${task.id})`;
const firstLine = (wrong) => wrong.split("\n").find((l) => /error TS|✖ (?!failing)|missing/.test(l))?.trim().slice(0, 170) ?? wrong.slice(0, 170);

/** How many characters fit into a message: Gemma's free limit is 16,000 tokens a minute, for the message and what Tirion adds to it. */
const room = (model) => (isLocal(model) ? 14_000 : model.startsWith("gemma") ? 38_000 : 200_000);
/** The files a step needs, the most important first. One that is too long for this model is shown by what it exports, or left out. */
function filesFor(task, space) {
  const read = (f) => fs.readFileSync(whereIs(f), "utf8").trimEnd();
  const whole = [...task.tests.map(testPath), ...(task.brings ?? []).filter((b) => b.endsWith(".ts")).map(testPath), ...(task.reads ?? [])];
  const heads = [...task.writes.filter((f) => fs.existsSync(path.join(REPO, f))), ...(task.api ?? [])];
  const out = [];
  const add = (heading, text) => {
    const block = `### ${heading}\n\`\`\`\n${text}\n\`\`\``;
    if (block.length > space) return false;
    space -= block.length;
    return out.push(block) > 0;
  };
  const short = (f) => add(`${f} (only what it exports)`, exportsOf(f));
  heads.forEach(short); // short, and the imports depend on them
  for (const f of whole) if (!add(f, read(f)) && !short(f)) say(`${task.id} ${f} doesn't fit into the message`);
  return out;
}
const pageOf = (task) => fs.readFileSync(path.join(REPO, "docs", "tirion-prompts", task.spec), "utf8").trim();
/** The task without the sections about its other files: they get a step of their own. */
const pageFor = (task, file) => pageOf(task).split(/\n(?=## )/).filter((s) => !task.writes.some((f) => f !== file && s.startsWith(`## \`${f}\``))).join("\n");
function fileText(task, file, hint, model) {
  const parts = [pageFor(task, file), ...(hint ? [`A hint from the reviewer: ${hint}`] : [])];
  const begin = `## Begin\n\nThis step writes one file of the task: ${file}, complete, with write_file. ${task.writes.length > 1 ? `The other file${task.writes.length > 2 ? "s" : ""} (${task.writes.filter((f) => f !== file).join(", ")}) get${task.writes.length > 2 ? "" : "s"} a step of its own.` : ""} Then stop.`;
  if (hint?.includes("\n```")) return [hint, begin].join("\n\n"); // the review gives the whole text: nothing else is needed
  return [...parts, "## Files you need", ...filesFor(task, room(model) - parts.join("").length - begin.length - 200), begin].join("\n\n");
}
function repairText(task, wrong, hint, model) {
  const parts = hint ? [`${task.writes.join(" and ")} ${task.writes.length > 1 ? "are" : "is"} there already, from the task "${task.what}". The reviewer names what to change:\n\n${hint}`]
    : [pageOf(task), `The files of this task are there already: ${task.writes.join(", ")}.`, ...(wrong ? [`What is wrong now:\n\n${wrong.slice(0, 5000)}`] : [])];
  const begin = "## Begin\n\n1: read_slice of the file you have to change, whole. 2: all corrections with apply_patch, in one answer. Then stop and run nothing: the build script runs the types and the tests. Change only what is named here; everything else in the file stays as it is. Never change a test.";
  const files = hint ? [] : filesFor(task, room(model) * 0.6 - parts.join("").length - begin.length - 200); // the rest is for the file it reads
  return [...parts, ...(files.length ? ["## Files you need", ...files] : []), begin].join("\n\n");
}
/** One file or one correction per session, until the types and all tests pass. */
async function buildInSteps(state, hint, wrong, finish) {
  const { task } = state;
  const touched = () => git("status", "--porcelain", "-uall", "--", ...task.writes).out.trim() !== "";
  const step = async (models, textFor, tools, requests) => {
    if (!(await untilFree(task, models))) return false;
    const patience = tools.length === 1 || isLocal(order[0]) ? 330 : 75; // a whole file takes Gemma three minutes
    Object.assign(state, { session: null, model: order[0], models, textFor, tools, requests, patience });
    const head = git("rev-parse", "HEAD").out.trim(), text = textFor(order[0]);
    say(`${task.id} ${tools.length === 1 ? "one new file" : "a correction"}: ${text.length} characters for Tirion, ${order[0]}`);
    const went = await work_on(state, text);
    if (went) tidy(task, head);
    return went;
  };
  for (let round = 1; round <= 2 * ROUNDS; round++) {
    const missing = task.writes.find((f) => !fs.existsSync(path.join(REPO, f)));
    if (missing) {
      if (!(await step(WRITERS.length ? WRITERS : MODELS, (m) => fileText(task, missing, hint, m), ["write_file"], 1))) return false;
      wrong = null;
      if (task.writes.some((f) => !fs.existsSync(path.join(REPO, f)))) continue;
      hint = undefined;
    } else if (hint) { // the reviewer's corrections, one session each
      for (const words of hint.split(/\n-{3,}\n/)) if (!(await step(MODELS, (m) => repairText(task, wrong, words.trim(), m), ["read_slice", "apply_patch"], 3))) return false;
      hint = undefined;
    } else if (touched() && isLocal(MODELS[0])) { // it can make an exact correction, not find one
      say(`${task.id} is still red: the reviewer says what to change`);
      return false;
    } else if (wrong || !touched()) {
      const now = wrong;
      if (!(await step(MODELS, (m) => repairText(task, now, undefined, m), ["read_slice", "apply_patch", "write_file"], 8))) return false;
    }
    wrong = await check(task);
    if (!wrong && touched()) return finish(round);
    say(`${task.id} round ${round} is red: ${wrong ? firstLine(wrong) : "nothing was changed"}`);
  }
  say(`${task.id} STILL RED after ${2 * ROUNDS} small sessions: stopping here for a review`);
  return false;
}
async function build(task, hint) {
  const subject = title(task);
  if (done().includes(subject)) { say(`${task.id} is built already`); return true; }
  if (SMALL && !hint && isLocal(MODELS[0])) hint = task.hint; // SonarQube's findings, one session each
  if (SMALL) task.files = { ...task.files, "instructions.md": path.join("docs", "tirion-prompts", "instructions.md") };
  bring(task);
  for (const m of STRONG) if (!MODELS.includes(m) && order.includes(m)) order.splice(order.indexOf(m), 1); // they helped with the task before
  if (task.strong) order.unshift(...helpers());
  if (order.length === 0) { say(`${task.id} no free model is left for today`); return false; }
  const already = git("status", "--porcelain", "-uall", "--", ...task.writes).out.trim();
  const state = { task, model: order[0], session: null, sessions: new Set(), said: "", prompt: SMALL ? "" : promptFor(task, hint) };
  const finish = (rounds) => {
    const log = path.join("docs", "tirion-sessions", `${task.spec.replace(/\.md$/, "")}.log`);
    fs.mkdirSync(path.join(REPO, path.dirname(log)), { recursive: true });
    fs.writeFileSync(path.join(REPO, log), state.said.trimStart());
    commit([...task.writes, log], subject, `Task: docs/tirion-prompts/${task.spec}\nTirion session: ${[...state.sessions].join(", ") || state.session}\nModel: ${[...new Set([...state.said.matchAll(/^=====\s\S+ (\S+)$/gm)].map((m) => m[1]))].join(", ")}\nRounds: ${rounds}`);
    say(`${task.id} GREEN after ${rounds} round(s): committed ${git("log", "-1", "--format=%h").out.trim()}`);
    return true;
  };
  let text = state.prompt, wrong = null;
  if (already) { // this script was stopped while Tirion was at work: its log goes on, and perhaps the files are done
    const earlier = path.join(work, `${task.id}.log`);
    if (fs.existsSync(earlier)) state.said = fs.readFileSync(earlier, "utf8");
    const sessions = [...state.said.matchAll(/sess_[a-z0-9]+/g)].map((m) => m[0]), models = [...state.said.matchAll(/^=====\s\S+ (\S+)$/gm)].map((m) => m[1]);
    sessions.forEach((id) => state.sessions.add(id));
    wrong = await check(task);
    if (!wrong && sessions.length && !(SMALL && hint)) {
      Object.assign(state, { session: sessions.at(-1), model: models.at(-1) });
      return finish(new Set(sessions).size);
    }
    text += "\n\nAn earlier session wrote the files of this task. Read them first and go on from there.";
    if (wrong) text += ` What is still wrong:\n\n${wrong}`;
  }
  if (SMALL) return buildInSteps(state, hint, wrong, finish);
  say(`${task.id} ${task.what}: ${state.prompt.length} characters for Tirion, ${state.model}`);
  for (let round = 1; round <= ROUNDS; round++) {
    const head = git("rev-parse", "HEAD").out.trim();
    if (!(await work_on(state, text))) return false;
    const foreign = tidy(task, head);
    wrong = await check(task);
    if (!wrong) return finish(round);
    say(`${task.id} round ${round} is red: ${firstLine(wrong)}`);
    const better = round === 3 ? helpers() : [];
    if (better.length) {
      order.unshift(...better);
      Object.assign(state, { model: order[0], session: null });
      say(`${task.id} still red after ${round} rounds: ${state.model} takes over in a new session`);
      text = `${state.prompt}\n\nAn earlier session wrote the files of this task, but they are still wrong. Read them, then correct them, or write them again from the task. What is wrong now:\n\n${wrong}`;
      continue;
    }
    const back = foreign.length ? `I took back your changes to ${foreign.join(", ")}: this task doesn't name them.\n\n` : "";
    text = `${back}${wrong}\n\nCorrect this in ${task.writes.join(", ")}. If one function is wrong in several places, write it again from the task instead of patching it. Never change a test. Then run the checks yourself.`;
  }
  say(`${task.id} STILL RED after ${ROUNDS} rounds: stopping here for a review`);
  return false;
}

// ---------------------------------------------------------------- SonarQube

const SONAR = "https://sonarcloud.io/api", PROJECT = "Maaadhavq_night-hire";
const ask = async (query) => (await fetch(`${SONAR}/${query}`, { signal: AbortSignal.timeout(20_000) })).json();
/** What helps with the rules that come up most, in our own words. */
const ADVICE = {
  S8786: "A pattern is slow on long lines when two parts next to each other can match the same characters (`\\s*` before `.*`, `.+` before `[^x]*`). Let them exclude each other, limit how often a part may repeat (`{0,200}`), or use plain string methods: `indexOf`, `startsWith`, `endsWith`, `trim`, `split`.",
  S4036: "Start programs with the fixed paths from `src/bins.ts`, never by name.",
};
ADVICE.S5852 = ADVICE.S8786;
/** Waits until SonarQube has read the last commit of the pull request, then says what it found in our code. */
async function sonarFindings(pr) {
  const head = git("rev-parse", "HEAD").out.trim();
  for (let i = 0; ; i++) {
    const seen = (await ask(`project_pull_requests/list?project=${PROJECT}`)).pullRequests?.find((p) => p.key === pr);
    if (seen?.commit?.sha === head || process.argv.includes("--dry")) { say(`SonarQube on pull request #${pr}: gate ${seen?.status?.qualityGateStatus}, ${seen?.status?.codeSmells} code smells, ${seen?.status?.bugs} bugs`); break; }
    if (i === 45) throw new Error("SonarQube has not read the last commit after 15 minutes");
    await sleep(20);
  }
  const issues = (await ask(`issues/search?componentKeys=${PROJECT}&pullRequest=${pr}&resolved=false&ps=300`)).issues ?? [];
  const hotspots = (await ask(`hotspots/search?projectKey=${PROJECT}&pullRequest=${pr}&status=TO_REVIEW&ps=300`)).hotspots ?? [];
  return [...issues, ...hotspots].map((i) => ({ file: i.component.split(":")[1], line: i.line ?? 1, rule: (i.rule ?? i.ruleKey).split(":").pop(), message: i.message }))
    .filter((i) => /^(src|bin)\//.test(i.file)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .filter((i, k, all) => all.findIndex((o) => o.file === i.file && o.line === i.line && o.rule === i.rule) === k); // twice on one line is one repair
}
/** The findings as tasks for Tirion: file by file, and not more than six in one task when a file allows it. */
function sonarTasks(pr, found) {
  const parts = [];
  for (const file of new Set(found.map((i) => i.file))) {
    const here = found.filter((i) => i.file === file), last = parts.at(-1);
    if (last && last.length + here.length <= 6) last.push(...here); else parts.push(here);
  }
  const first = done().filter((l) => l.startsWith("Tirion: what SonarQube found")).length + 1;
  return parts.map((part, k) => {
    const n = first + k, spec = `sonarqube-${n}.md`, files = [...new Set(part.map((i) => i.file))], names = files.map((f) => path.basename(f));
    const advice = [...new Set(part.map((i) => ADVICE[i.rule]).filter(Boolean))];
    const lineOf = (i) => (fs.readFileSync(path.join(REPO, i.file), "utf8").split("\n")[i.line - 1] ?? "").trim().slice(0, 300);
    const text = [`SonarQube reads every pull request of this repository. On pull request #${pr} it found ${part.length === 1 ? "this problem" : `these ${part.length} problems`}.`,
      "Correct each one at its cause, without changing what the code does. Never silence a rule. Change only what a finding needs: small edits, not a rewrite.",
      part.map((i) => `- \`${i.file}\` line ${i.line}: ${i.message} (${i.rule})\n  \`${lineOf(i)}\``).join("\n"),
      ...(advice.length ? [advice.join("\n\n")] : []),
      "Tests: `node --import tsx --test tests/*.test.ts`"].join("\n\n");
    fs.writeFileSync(path.join(INBOX, spec), `${text}\n`);
    return { id: `S${n}`, spec, what: `what SonarQube found on pull request #${pr} in ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`, writes: files, reads: files, tests: [], edits: true, hint: part.map((i) => `In \`${i.file}\`, SonarQube found on line ${i.line}: ${i.message} (${i.rule})${ADVICE[i.rule] ? `\n${ADVICE[i.rule]}` : ""}\nThe line is:\n${lineOf(i)}\nOne correction, one operation: replace exactly this line by one that does the same without the problem. Nothing else changes.`).join("\n---\n") };
  });
}

/** The list of tasks with this name in the inbox. */
function tasksOf(name) {
  const list = fs.readdirSync(INBOX).find((f) => f === name && f.endsWith(".json"));
  if (!list) throw new Error("there is no such list of tasks");
  return JSON.parse(fs.readFileSync(path.join(INBOX, list), "utf8"));
}
const PR = String(Number.parseInt(arg("pr") ?? "", 10));
const tasks = trackFile === "sonarqube" ? sonarTasks(PR, await sonarFindings(PR)) : tasksOf(trackFile);
if (process.argv.includes("--dry")) { say(`${tasks.length} task(s), their pages are in the inbox`); process.exit(0); }
const from = arg("only") ?? arg("from");
const start = from ? tasks.findIndex((t) => t.id === from) : 0;
if (start < 0) throw new Error(`no task ${from} in ${trackFile}`);
const todo = arg("only") ? [tasks[start]] : tasks.slice(start);
const finished = done(), isBuilt = (task) => finished.includes(title(task));
const next = todo.find((task) => !isBuilt(task)); // a hint is about the first part that isn't built yet
if (next && process.argv.includes("--edit")) next.edits = true; // its draft is good: small corrections, not a new file
for (const task of todo) if (!(await build(task, task === next ? arg("hint") : undefined))) process.exit(3);
say(`all ${todo.length} task(s) of ${trackFile} are built`);
