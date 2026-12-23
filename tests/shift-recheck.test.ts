// When is a repo checked again? Only the decision, without a clock or a network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-recheck-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
const { currentShift, gitRemoteHead, internet, istClock, lastResult, loadTargets, recheck, repoLabel, shiftStatePath, tagOf } = await import("../src/shift/night.js");

const NOW = Date.parse("2026-12-23T00:00:00Z");
const every = { recheckMs: 120 * 60_000, hiccupMs: 20 * 60_000 };
const last = (minutesAgo: number, over: object = {}) => ({ runId: "n-app-3.14", repo: "app", image: "docker.io/library/python:3.14-slim", status: "pass" as const, cause: "none", commit: "abc1234", finishedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), ...over });

test("nothing changed and not two hours old: not now, and when it is due", () => {
  assert.deepEqual(recheck(last(30), "abc1234fff", NOW, every), { why: null, due: NOW + 90 * 60_000 });
  assert.equal(recheck(last(30), null, NOW, every).why, null, "no answer from GitHub is not a new commit");
});

test("a new commit is checked at once", () => {
  assert.equal(recheck(last(1), "9999999888", NOW, every).why, "new commit 9999999 on the default branch (last checked abc1234): checking again on 3.14");
});

test("after two hours it is checked again: the world outside changes too", () => {
  assert.equal(recheck(last(121), "abc1234fff", NOW, every).why, "last checked 121 min ago on 3.14: checking again (base images and package indexes change overnight)");
});

test("a network hiccup or a crashed check is tried again after 20 minutes", () => {
  assert.deepEqual(recheck(last(5, { status: "fail", cause: "network" }), null, NOW, every), { why: null, due: NOW + 15 * 60_000 });
  assert.equal(recheck(last(21, { status: "error", cause: "crew-error" }), null, NOW, every).why, "the check on 3.14 21 min ago hit a network hiccup: trying again");
});

test("the same on Node, with a result that has no commit yet", () => {
  const node = { image: "docker.io/library/node:24-slim", commit: undefined };
  assert.equal(recheck(last(125, node), "9999999888", NOW, every).why, "last checked 125 min ago on 24: checking again (base images and package indexes change overnight)");
  assert.deepEqual(recheck(last(125, node), "9999999888", NOW, { recheckMs: 600 * 60_000, hiccupMs: 1 }), { why: null, due: NOW + 475 * 60_000 });
  assert.equal(recheck(last(6, { ...node, cause: "network" }), null, NOW, { recheckMs: 5 * 60_000, hiccupMs: 20 * 60_000 }).why, "the check on 24 6 min ago hit a network hiccup: trying again", "whichever comes first");
});

test("names, versions, clocks", () => {
  assert.deepEqual(["me/app", "app", "file:///tmp/x/app", "file://C:\\x\\app"].map(repoLabel), ["app", "app", "app", "app"]);
  assert.deepEqual(["docker.io/library/python:3.14-slim", "docker.io/library/node:22-slim"].map(tagOf), ["3.14", "22"]);
  assert.equal(istClock(NOW), "05:30 IST");
  assert.equal(istClock(Date.parse("2026-12-23T19:45:59Z")), "01:15 IST");
});

test("the newest result of a repo on a version, not one of another repo or version", () => {
  const dir = path.join(process.env.NIGHT_HIRE_WORK_DIR!, "results");
  assert.equal(lastResult("n", "app", "3.14"), null, "no folder yet");
  fs.mkdirSync(dir, { recursive: true });
  const put = (name: string, minutesAgo: number) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ ...last(minutesAgo), runId: name }));
  put("n-app-3.14", 60);
  put("n-app-3.14-c4", 10);
  put("n-app-3.14-c12", 30);
  put("n-app-3.13", 1);
  put("n-app-3.14-copy", 2);
  put("n-app2-3.14", 1);
  assert.equal(lastResult("n", "app", "3.14")?.runId, "n-app-3.14-c4");
  assert.equal(lastResult("n", "nobody", "3.14"), null);
});

test("a shift keeps its id until its end is over", () => {
  const a = currentShift(1), b = currentShift(5);
  assert.deepEqual([a.resumed, b.resumed, b.nightId === a.nightId, b.endsAt === a.endsAt], [false, true, true, true]);
  assert.ok(Math.abs(Date.parse(a.endsAt) - Date.now() - 3600_000) < 5_000);
  const saved = JSON.parse(fs.readFileSync(shiftStatePath(), "utf8"));
  assert.ok(!("resumed" in saved));
  fs.writeFileSync(shiftStatePath(), JSON.stringify({ ...saved, nightId: "night-20201224-0200", endsAt: "2020-12-24T00:00:00Z" }));
  const next = currentShift(2);
  assert.ok(!next.resumed && next.nightId !== "night-20201224-0200" && Date.parse(next.endsAt) > Date.now());
});

test("the targets: the crew's own list, or another file", () => {
  assert.ok(loadTargets().length > 5 && loadTargets().every((t) => t.repo && ["python", "node"].includes(t.lang)));
  const file = path.join(tmp, "targets.json");
  fs.writeFileSync(file, JSON.stringify({ targets: [{ repo: "me/app", lang: "node" }] }));
  process.env.NIGHT_HIRE_TARGETS_FILE = file;
  assert.deepEqual(loadTargets(), [{ repo: "me/app", lang: "node" }]);
  delete process.env.NIGHT_HIRE_TARGETS_FILE;
});

test("the internet is there when one of two places answers, even with an error page", async () => {
  const asked: string[] = [];
  const real = globalThis.fetch;
  const answers = (up: RegExp) => { globalThis.fetch = (async (url: any, init: any) => { asked.push(`${init?.method} ${url}`); if (up.test(String(url))) return new Response("", { status: 503 }); throw new Error("offline"); }) as any; };
  answers(/pypi\.org/);
  assert.equal(await internet(), true);
  answers(/nowhere/);
  assert.equal(await internet(), false);
  globalThis.fetch = real;
  assert.ok(asked.includes("HEAD https://github.com") && asked.includes("HEAD https://pypi.org/simple/pip/"), asked.join("\n"));
});

test("the newest commit of a repo on GitHub, or null", () => {
  const git = (...args: string[]) => spawnSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).stdout.trim();
  const repo = path.join(tmp, "github", "me", "app");
  git("init", "-q", "-b", "main", repo);
  git("-C", repo, "commit", "-q", "--allow-empty", "-m", "first");
  Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.file://${path.join(tmp, "github")}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/" }); // a folder in place of GitHub
  assert.equal(gitRemoteHead("me", "app"), git("-C", repo, "rev-parse", "HEAD"));
  assert.equal(gitRemoteHead("me", "nothing-here"), null);
  for (const name of ["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"]) delete process.env[name];
});
