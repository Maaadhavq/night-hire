// What the morning letter knows about a night, read from its results, fix records and log.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readNight } from "../src/report/night.js";
import { clock, day, duration, escapeHtml, listed, plural, sentence, versionList, versionName } from "../src/report/words.js";
import { at, busyNight, image, NIGHT, nightOnDisk } from "./helpers/night.js";

test("small words", () => {
  const ms = Date.parse(at(83));
  assert.deepEqual([clock(ms), day(ms), day(Date.parse("2026-12-22T18:29:00Z"))], ["03:23", "Wed 23 Dec", "Tue 22 Dec"], "times are IST");
  assert.deepEqual([4_400, 59_000, 131_000, 3_600_000, 23_400_000].map(duration), ["4 s", "59 s", "2 min", "1 h 0 min", "6 h 30 min"]);
  assert.deepEqual([plural(1, "kill"), plural(0, "kill"), plural(3, "kill")], ["1 kill", "0 kills", "3 kills"]);
  assert.deepEqual([listed([]), listed(["a"]), listed(["a", "b"]), listed(["a", "b", "c"])], ["", "a", "a and b", "a, b and c"]);
  assert.deepEqual([image("3.14"), image("22"), "3.14"].map(versionName), ["Python 3.14", "Node 22", "3.14"]);
  assert.equal(versionList(["Python 3.14", "Python 3.9", "Python 3.12", "Python 3.9"]), "Python 3.9, 3.12, 3.14");
  assert.equal(versionList(["Node 22"]), "Node 22");
  assert.deepEqual([sentence("It works"), sentence("It works. "), sentence("")], ["It works.", "It works.", ""]);
  assert.equal(escapeHtml(`<a href="x">Tom & Jerry's</a>`), "&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#039;s&lt;/a&gt;");
});

test("each project has one state, and its latest check per version", () => {
  const night = readNight(busyNight().input);
  assert.deepEqual(night.projects.map((p) => `${p.repo}: ${p.state}`), ["beacon: fixed", "chat: needs you", "job-finder: works", "quiz: waiting", "sensor-dashboard: works", "shop: fixed"]);
  assert.deepEqual(night.projects[0].checks.map((c) => `${c.version} ${c.result.status} ${c.fix?.pr?.number ?? ""}`), ["Python 3.12 pass ", "Python 3.14 fail 1"]);
  const n = nightOnDisk();
  n.check("app", "3.14", { status: "fail", cause: "network", finishedAt: at(5) });
  assert.equal(readNight(n.input).projects[0].state, "waiting", "a network hiccup is tried again: nothing for a person to do");
  n.check("app", "3.14", { finishedAt: at(50) }, "-c2");
  assert.equal(readNight(n.input).projects[0].state, "works", "the later check counts");
  assert.equal(readNight(n.input).firstDays, 2, "both were first days");
});

test("a pull request that was given up needs a person; so does a README without commands", () => {
  const n = nightOnDisk();
  n.check("app", "3.14", { status: "fail", cause: "tests-fail", fingerprint: "bbbbbbbbbbb1" });
  n.fix("bbbbbbbbbbb1", "app", { status: "needs-you", reason: "none of the 3 tries got a fresh new hire all the way through", pr: { number: 2, url: "https://github.com/me/app/pull/2" } });
  n.check("blank", "3.14", { findings: [{ kind: "no-setup-steps" }] });
  assert.deepEqual(readNight(n.input).projects.map((p) => p.state), ["needs you", "needs you"]);
});

test("the night's times, kills and counts come from its log", () => {
  const night = readNight(busyNight().input);
  assert.deepEqual([clock(night.startedAt), clock(night.endedAt), night.running], ["02:04", "08:34", false]);
  assert.deepEqual([night.firstDays, night.kills.map(clock), night.restarts, night.resumed.length, night.tirionSessions, night.mentorAnswers], [9, ["03:22", "04:50"], 2, 1, 2, 0]);
  assert.deepEqual(night.slowest, { repo: "sensor-dashboard", ms: 131_000 });
  assert.deepEqual(night.tickets.map((t) => t.repo), ["job-finder"]);
  assert.deepEqual(night.secrets, [{ repo: "shop", places: ["app/config.py line 30"] }]);
});

test("a night that is still running, a torn last line, other nights' results, an empty night", () => {
  const n = nightOnDisk();
  n.event(4, "START", null, "started");
  n.event(60, "STEP", "app", "diagnose: unknown (needs-you); Mentor: cause: a typo; fix: doc");
  fs.appendFileSync(n.file("events.jsonl"), '{"seq":3,"ts":"20');
  n.write("results/old.json", { runId: "night-20261222-0100-old-3.14", repo: "old", image: image("3.14"), status: "pass" });
  fs.writeFileSync(`${n.workDir}/results/torn.json`, "{");
  const night = readNight(n.input);
  assert.deepEqual([night.running, clock(night.endedAt), night.projects.length, night.mentorAnswers, night.slowest, night.nightId], [true, "03:00", 0, 1, null, NIGHT]);
});
