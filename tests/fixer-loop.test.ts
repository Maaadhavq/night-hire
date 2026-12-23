// The whole fix loop with real git repos in a temp folder; only Tirion, the containers and GitHub's API are fakes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-loop-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
for (const who of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${who}_NAME`] = "test";
  process.env[`GIT_${who}_EMAIL`] = "test@example.com";
}
const { tryFix, describeChange, perMinuteWait, dailyQuotaUsedUp } = await import("../src/fixer.js");
const { saveJson, loadJson } = await import("../src/state.js");
const { checkpointPath } = await import("../src/runner.js");

const IMAGE = (v: string) => `docker.io/library/python:${v}-slim`;
const README = "# App\n\n```bash\npip install -r requirements.txt\nuvicorn app:app\n```\n";
const record = (fp: string) => path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", `${fp}.json`);
const run = (over: object) => ({ exitCode: 0, timedOut: false, durationMs: 1000, lastStep: 2, stdoutTail: "", stderrTail: "", ready: "the app answered on port 8000", ...over });
const noWheel = run({ exitCode: 1, lastStep: 1, ready: "", stderrTail: "error: failed-wheel-build-for-install\n╰─> pydantic-core\nFailed to build installable wheels" });
const noModule = run({ exitCode: 1, lastStep: 2, ready: "", stdoutTail: "ModuleNotFoundError: No module named 'psycopg'" });

/** A remote with one commit, and everything the fixer talks to. */
function world(name: string, requirements: string) {
  const remote = path.join(tmp, `${name}.git`);
  const seed = path.join(tmp, `${name}-seed`);
  const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });
  fs.mkdirSync(seed, { recursive: true });
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  git(seed, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(seed, "README.md"), README);
  fs.writeFileSync(path.join(seed, "requirements.txt"), requirements);
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "first");
  git(seed, "push", "-q", remote, "main");
  const gh: string[][] = [];
  const events: string[] = [];
  const asked: any[] = [];
  const w = {
    gh, events, asked, seed, remote, git,
    openPrs: "[]",
    /** Tirion's turns, in order: each edits the working copy or returns how it stopped. */
    turns: [] as ((dir: string) => object | void)[],
    container: (_req: string, _image: string): any => run({}),
    files: (rev: string, file: string) => git(remote, "show", `${rev}:${file}`).stdout,
    ops: {
      sh: (cmd: string, args: string[], cwd?: string) => {
        if (/gh$/.test(cmd)) {
          gh.push(args);
          return { code: 0, out: args[1] === "list" ? w.openPrs : args[1] === "create" ? `https://github.com/o/${name}/pull/7\n` : "" };
        }
        const r = spawnSync(cmd, args.map((a) => (a.startsWith("https://github.com/") ? remote : a)), { cwd, encoding: "utf8" });
        return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
      },
      tirion: async (o: any) => {
        asked.push(o);
        const how = w.turns.shift()?.(o.worktreeDir) ?? {};
        return { status: "succeeded", sessionId: "sess_abc", stdoutTail: "", durationMs: 1, ...how } as any;
      },
      run: async (o: any) => w.container(fs.readFileSync(path.join(o.repoDir, "requirements.txt"), "utf8"), o.image),
      gate: async () => "OK",
      sleep: async () => {},
      wheelFix: async () => ({ pkg: "pydantic", from: "2.10.4", to: "2.12.0" }),
      majors: async () => [],
    },
  };
  return w;
}
const failure = (repo: string, fp: string, over: object = {}) => ({
  runId: `n-${repo}-3.14`, repo, image: IMAGE("3.14"), status: "fail" as const, failedStep: "1", cause: "no-wheel-for-python", fixKind: "code",
  fingerprint: fp, confident: true, summary: "A pinned version of pydantic-core has no ready-made build for this Python.", finishedAt: "2026-12-23T00:00:00Z", ...over,
});
const fix = (w: ReturnType<typeof world>, r: any) => tryFix(r, { nightId: `night-${r.repo}`, owner: "o", event: (k, _r, _s, m) => { w.events.push(`${k} ${m}`); } }, w.ops as any);
const setReq = (dir: string, text: string) => fs.writeFileSync(path.join(dir, "requirements.txt"), text);

test("a change that helped is kept while Tirion fixes the next problem; a version that was already broken doesn't block", async () => {
  const w = world("two-problems", "pydantic==2.10.4\nsqlalchemy>=2.0\n");
  // 3.14 needs both changes; 3.13 needs the second; 3.12 stops at step 2 with or without them.
  w.container = (req, image) => {
    if (image.includes("3.12")) return run({ exitCode: 1, lastStep: 2, ready: "", stdoutTail: "KeyError: 'APP_SECRET_KEY'" });
    if (req.includes("2.10.4") && image.includes("3.14")) return noWheel;
    return req.includes("psycopg[binary]") ? run({}) : noModule;
  };
  w.turns = [
    (dir) => setReq(dir, "pydantic==2.12.0\nsqlalchemy>=2.0\n"),
    (dir) => setReq(dir, "pydantic==2.12.0\nsqlalchemy>=2.0\npsycopg[binary]\n"),
  ];
  // What the failed check left behind: the error output the crew looks the package up from.
  saveJson(checkpointPath("n-two-problems-3.14"), { state: { nodes: { attempt: { content: { stdoutTail: "", stderrTail: noWheel.stderrTail } } } } });
  await fix(w, failure("two-problems", "aaaaaaaaaaa1"));
  assert.equal(w.asked.length, 2, w.events.join("\n"));
  assert.match(w.asked[0].task, /pydantic 2\.12\.0 is the oldest release/, "the fact from PyPI is in the first task");
  assert.match(w.asked[1].task, /keep it\. Another brand-new new hire got past it/);
  assert.match(w.asked[1].task, /`psycopg` comes from the PyPI package `psycopg\[binary\]`/);
  const create = w.gh.find((a) => a[1] === "create")!;
  assert.match(create[create.indexOf("--title") + 1], /raise pydantic from 2\.10\.4 to 2\.12\.0, add psycopg\[binary\]/);
  const body = create[create.indexOf("--body") + 1];
  assert.match(body, /`python:3\.14-slim`: passed, the app answered on port 8000/);
  assert.match(body, /`python:3\.12-slim`: still stops at step 2, as it does without this change/);
  const rec: any = loadJson(record("aaaaaaaaaaa1"), null);
  assert.deepEqual(rec.provenOn, [IMAGE("3.14"), IMAGE("3.13")]);
  assert.match(w.files("night-hire/two-problems/aaaaaaaaaaa1", "requirements.txt"), /psycopg\[binary\]/, "pushed");

  // 3.13 fails on the default branch for the second problem: the same open pull request fixes it, so no second one.
  const before = w.gh.length;
  await fix(w, failure("two-problems", "aaaaaaaaaaa2", { image: IMAGE("3.13"), runId: "n-two-problems-3.13", failedStep: "2", cause: "module-not-found" }));
  assert.equal(w.gh.length, before);
  assert.equal(w.asked.length, 2);
  assert.ok(w.events.some((e) => /^SKIP .*already open as PR #7/.test(e)));
  assert.equal((loadJson(record("aaaaaaaaaaa2"), null) as any).pr.number, 7, "the report can point to it");
});

test("a pull request proven with the older check is proven again, without Tirion, and its description says how", async () => {
  const w = world("old-pr", "pydantic==2.10.4\n");
  const fp = "bbbbbbbbbbb1";
  const branch = `night-hire/old-pr/${fp}`;
  w.git(w.seed, "checkout", "-q", "-b", branch);
  setReq(w.seed, "pydantic==2.12.0\n");
  w.git(w.seed, "commit", "-q", "-am", "Night Hire: fix", "-m", `Night-Hire-Task: ${fp}`);
  w.git(w.seed, "push", "-q", w.remote, branch);
  saveJson(record(fp), { fingerprint: fp, repo: "old-pr", branch, status: "pr-open", pr: { number: 1, url: "https://github.com/o/old-pr/pull/1" }, verifiedOn: IMAGE("3.14") });
  w.openPrs = JSON.stringify([{ number: 1, url: "https://github.com/o/old-pr/pull/1" }]);
  await fix(w, failure("old-pr", fp));
  assert.equal(w.asked.length, 0, "the branch already holds the fix");
  assert.ok(w.gh.some((a) => a[1] === "edit" && a.includes("1") && a.some((x) => /answered on port 8000/.test(x))), JSON.stringify(w.gh));
  assert.ok(!w.gh.some((a) => a[1] === "create"));
  // And from now on it is left alone.
  w.events.length = 0;
  await fix(w, failure("old-pr", fp));
  assert.deepEqual(w.events, [`SKIP fix ${fp} already open as PR #1`]);
});

test("an open pull request that doesn't survive the stricter check gets a comment, not silence", async () => {
  const w = world("weak-pr", "pydantic==2.10.4\n");
  const fp = "ccccccccccc1";
  const branch = `night-hire/weak-pr/${fp}`;
  w.git(w.seed, "checkout", "-q", "-b", branch);
  setReq(w.seed, "pydantic==2.12.0\n");
  w.git(w.seed, "commit", "-q", "-am", "Night Hire: fix", "-m", `Night-Hire-Task: ${fp}`);
  w.git(w.seed, "push", "-q", w.remote, branch);
  saveJson(record(fp), { fingerprint: fp, repo: "weak-pr", branch, status: "pr-open", pr: { number: 1, url: "u" }, verifiedOn: IMAGE("3.14") });
  w.container = () => run({ exitCode: 97, lastStep: 2, ready: "", stdoutTail: 'psycopg2.OperationalError: connection to server at "localhost", port 5432 failed' });
  await fix(w, failure("weak-pr", fp));
  const comment = w.gh.find((a) => a[1] === "comment");
  assert.ok(comment && /not ready/.test(comment[comment.indexOf("--body") + 1]), JSON.stringify(w.gh));
  assert.equal((loadJson(record(fp), null) as any).reason, "the next problem needs a person");
});

test("a per-minute limit is waited out and a permission question refused, in the same Tirion session", async () => {
  const w = world("limits", "pydantic==2.10.4\n");
  w.container = (req) => (req.includes("2.12.0") ? run({}) : noWheel);
  w.turns = [
    () => ({ status: "failed", stdoutTail: "error: provider request failed: (RESOURCE_EXHAUSTED): You exceeded your current quota\n  next: wait 58s, then retry it in the session" }),
    () => ({ status: "failed", stdoutTail: "error: non-interactive prompt requested permission; rerun with --prompt-permission-mode auto-approve-ask" }),
    (dir) => setReq(dir, "pydantic==2.12.0\n"),
  ];
  await fix(w, failure("limits", "ddddddddddd1"));
  assert.deepEqual(w.asked.map((a) => a.resume ?? null), [null, "sess_abc", "sess_abc"]);
  assert.match(w.asked[2].task, /editing the files/);
  assert.ok(w.gh.some((a) => a[1] === "create"), w.events.join("\n"));
  assert.equal((loadJson(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", "tirion-budget-night-limits.json"), null) as any).used, 1, "one session, however often it was continued");
});

test("a used-up or overloaded model rests and the next one takes over; with none left the fix waits, untried", async () => {
  const w = world("models", "pydantic==2.10.4\n");
  w.container = (req) => (req.includes("2.12.0") ? run({}) : noWheel);
  const daily = { status: "failed", stdoutTail: "error: provider request failed: (RESOURCE_EXHAUSTED) limit: 500, model: x, description: Generate content requests per day limit exceeded on Free Tier. Please retry in 14h17m16.005057096s." };
  const busy = { status: "failed", stdoutTail: "error: provider request failed: This model is currently experiencing high demand. Please try again later." };
  w.turns = [() => daily, () => busy, () => daily, () => busy];
  const file = (name: string) => loadJson(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", `${name}-night-models.json`), {}) as any;
  await fix(w, failure("models", "fffffffffff1"));
  assert.deepEqual(w.asked.map((a) => a.model), ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemma-4-26b-a4b-it"]);
  assert.equal((loadJson(record("fffffffffff1"), null) as any).status, "waiting");
  assert.equal(file("attempts").models, 0, "it doesn't count as tried");
  assert.equal(w.gh.length, 0);
  // While all four rest, the next check asks nobody and spends no session.
  await fix(w, failure("models", "fffffffffff1"));
  assert.equal(w.asked.length, 4);
  assert.equal(file("tirion-budget").used, 1);
  // One is back: the fix goes through.
  saveJson(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", "quota-night-models.json"), { ...file("quota"), "gemini-3.1-flash-lite": Date.now() - 1 });
  w.turns = [(dir) => setReq(dir, "pydantic==2.12.0\n")];
  await fix(w, failure("models", "fffffffffff1"));
  assert.equal(w.asked[4].model, "gemini-3.1-flash-lite");
  assert.ok(w.gh.some((a) => a[1] === "create"), w.events.join("\n"));
});

test("a careless fix is sent back by the guard; a cheat ends it", async () => {
  const w = world("careless", "# 2.10.4: the last one we tested\npydantic==2.10.4\n");
  w.container = (req) => (req.includes("2.12.0") ? run({}) : noWheel);
  w.turns = [
    (dir) => setReq(dir, "pydantic>=2.12.0\n"),
    (dir) => setReq(dir, "# 2.10.4: the last one we tested\npydantic==2.12.0\n"),
  ];
  await fix(w, failure("careless", "eeeeeeeeeee1"));
  assert.ok(w.events.some((e) => /^GUARD .*pin-loosened/.test(e)), w.events.join("\n"));
  assert.match(w.asked[1].task, /guard refused your change/);
  assert.ok(w.gh.some((a) => a[1] === "create"));

  const cheat = world("cheat", "pydantic==2.10.4\n");
  cheat.turns = [(dir) => fs.writeFileSync(path.join(dir, "README.md"), README.replace("requirements.txt", "requirements.txt || true"))];
  await fix(cheat, failure("cheat", "eeeeeeeeeee2"));
  assert.equal(cheat.asked.length, 1);
  assert.equal(cheat.gh.length, 0);
  assert.equal((loadJson(record("eeeeeeeeeee2"), null) as any).reason, "cheat guard");
});

test("changes and limits are read correctly", () => {
  const diff = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n${lines.join("\n")}\n`;
  assert.equal(describeChange(diff("requirements.txt", "-pandas>=2.0.0", "+pandas>=2.0.0,<3")), "change pandas to `pandas>=2.0.0,<3`");
  assert.equal(describeChange(diff("README.md", "+```bash", "+sudo apt-get install -y libgomp1", "+```")), "README: add `sudo apt-get install -y libgomp1`");
  assert.equal(perMinuteWait("(RESOURCE_EXHAUSTED) next: wait 58s, then retry"), 63);
  assert.equal(perMinuteWait("error: tool call failed"), null);
  assert.equal(perMinuteWait("RESOURCE_EXHAUSTED limit: 500, model: x. Please retry in 14h52m."), null);
  assert.equal(dailyQuotaUsedUp("RESOURCE_EXHAUSTED quota limit: 250000 input tokens; wait 58s"), false);
});
