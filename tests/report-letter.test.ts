// The morning letter: clear, useful, honest about what went wrong, and in the new hire's own voice.
import test from "node:test";
import assert from "node:assert/strict";
import { letter } from "../src/report/letter.js";
import { readNight } from "../src/report/night.js";
import { page } from "../src/report/page.js";
import { ready } from "../src/report/story.js";
import { at, busyNight, image, NIGHT, nightOnDisk } from "./helpers/night.js";

const LETTER = `*Night Hire · Wed 23 Dec · worked 02:04 to 08:34 IST (6 h 30 min)*

Good morning,

last night I had 9 first days at work, in 6 projects of yours. Each one on an empty machine, with nothing but the README.

**Can a stranger run it today? 2 yes · 2 fixed tonight · 1 need you · 1 waiting for Tirion**

### Ready for your review (2)
I got stuck here. Tirion changed the project on a branch, and brand-new new hires tried again. Nothing is merged: that is your call.

- **beacon** [#1](https://github.com/me/beacon/pull/1): raise pydantic from 2.10.4 to 2.12.0, change pandas to \`pandas>=2.0.0,<3\`. New hires got through on Python 3.12, 3.13, 3.14; SonarQube passed.
- **shop** [#4](https://github.com/me/shop/pull/4): raise pydantic from 2.10.4 to 2.12.0. New hires got through on Python 3.14; SonarQube had nothing to check.

### First tickets (1)
These projects set up fine, so I picked up a small problem SonarQube had reported.

- **job-finder** [#9](https://github.com/me/job-finder/pull/9): Don't use \`utcnow\`. (\`jobs.py\`). SonarQube passed.

### Needs you (2)
1. **shop**: SonarQube found a password or key in the code (app/config.py line 30). Change it, then take it out of the code.
2. **chat**: The app needs a key, and the README doesn't say how to get one or run without it (Python 3.14). Say in the README which key it needs, where to get one, and how to try the app without it.

### Waiting for Tirion (1)
Nothing for you to do.

- **quiz**: The README never says how to install or run the project (Node 22). Tirion takes it as soon as it has free quota again.

### Works for a stranger (2)
- job-finder (Python 3.12, 3.13, 3.14)
- sensor-dashboard (Node 22)

### The night, hour by hour
- 02:04 First day. Nobody is here to ask, so I read the README.
- 02:06 beacon does not start, and I did exactly what the README says.
- 02:11 The first fix is ready: beacon. New hires who had never seen it got through.
- 02:15 job-finder works, so I ask for something to do: one small problem from SonarQube's list.
- 03:22 Somebody pulls my plug (\`kill -9\`). I come back and go on with beacon in the middle: 3 steps are done, and stay done.
- 04:50 And again. I come back, and nothing is lost.
- 08:34 End of my shift. Tomorrow is my first day again.

### What went wrong
- The crew was killed on purpose 2 times (\`kill -9\` at 03:22 and 04:50). It came back 2 times and went on with 1 unfinished piece of work at the step that was cut off.
- Tirion was not right the first time: 1 change went back to it with what was still wrong.
- Tirion's free models ran out of quota from 02:20 on, so some fixes are still waiting.
- 05:20 chat: I could not reach GitHub. That is my side, not yours.

### The night in numbers
9 first days · slowest: sensor-dashboard, 2 min · Tirion sessions: 2 · Mentor model answers: 0 · model bill: $0 (free tiers)

See you tonight,
your new hire

P.S. 2 of these pull requests share one line: raise pydantic from 2.10.4 to 2.12.0. If you start projects by copying an old one, fix that line there first.`;

test("the letter of a busy night, word for word", () => {
  assert.equal(letter(readNight(busyNight().input)), LETTER);
});

test("another night: other numbers and other times in the same sentences", () => {
  const n = nightOnDisk();
  n.check("app", "3.14", { status: "fail", cause: "tests-fail", summary: "The test of the password rules fails.", fingerprint: "eeeeeeeeeee1" });
  n.fix("eeeeeeeeeee1", "app", { status: "needs-you", reason: "none of the 3 tries got a fresh new hire all the way through" });
  n.check("shop", "3.12");
  n.write(`fixes/tickets-${NIGHT}.json`, { shop: "eeeeeeeeeee2" });
  n.fix("eeeeeeeeeee2", "shop", { title: "Night Hire: y", pr: { number: 5, url: "https://github.com/me/shop/pull/5" }, gate: "PENDING", ticket: { message: "Remove this unused import.", rule: "python:S1128", file: "shop.py", line: 3 } });
  n.event(1, "START", null, "started: 2 repos");
  n.event(2, "TICKET", "app", "needs you: SonarQube found 1 secret(s) in the code (a.py line 1)", { secrets: [{ file: "a.py", line: 1, message: "x" }] });
  for (const min of [10, 20, 30]) n.event(min, "FIX", "app", "Tirion gets another try at eeeeeeeeeee1, with what the last new hire hit");
  for (const min of [11, 21]) n.event(min, "GUARD", "app", "rejected eeeeeeeeeee1: pin-loosened (x)");
  for (const min of [12, 22]) n.event(min, "GATE", "shop", "SonarQube gate on PR #5: ERROR");
  for (const [i, min] of [40, 65, 239].entries()) {
    n.event(min, "CHAOS", null, `planned kill -9 #${i + 1}`);
    n.event(min + 1, "RESTART", null, `picked up ${NIGHT}: 2 repos`);
    if (i > 0) n.event(min + 1, "RESUME", "app", 'continued x after "plan"; skipped 3 finished step(s): clone, read, plan');
  }
  for (const [min, v] of [[100, "3.12"], [101, "3.13"]] as const) n.event(min, "ERROR", "app", `The container for this check did not start: python:${v}`);
  n.event(131, "FIX", "app", "gemini-3.5-flash-lite's free quota for today is used up; Tirion continues on the next model");
  const text = letter(readNight(n.input));
  for (const line of [
    "- **shop** [#5](https://github.com/me/shop/pull/5): Remove this unused import. (`shop.py`). SonarQube is still looking.",
    "### Needs you (2)\n1. **app**: SonarQube found a password or key in the code (a.py line 1).",
    "\n2. **app**: The test of the password rules fails (Python 3.14). None of Tirion's 3 tries got a new hire through, so this one is yours.",
    "- The crew was killed on purpose 3 times (`kill -9` at 02:40, 03:05 and 05:59). It came back 3 times and went on with 2 unfinished pieces of work at the step that was cut off.",
    "- Tirion was not right the first time: 3 changes went back to it with what was still wrong.",
    "- The guard refused 2 changes from Tirion.",
    "- SonarQube found problems in 2 versions of the pull requests.",
    "- Tirion's free models ran out of quota from 04:11 on.\n",
    "- 03:40 to 03:41, 2 times in 1 project: The container for this check did not start: python:3.12\n",
  ]) assert.ok(text.includes(line), `${line}\n---\n${text}`);
  const again = nightOnDisk();
  again.check("app", "3.14", { status: "fail", cause: "no-wheel-for-python", fingerprint: "eeeeeeeeeee3" });
  again.fix("eeeeeeeeeee3", "app", { title: "Night Hire: raise a from 1 to 2", pr: { number: 1, url: "u" }, provenOn: [image("3.13"), image("3.12")], gate: "OK" });
  for (const min of [5, 9]) again.event(min, "RESTART", null, `picked up ${NIGHT}: 1 repos`);
  const night = readNight(again.input);
  assert.match(letter(night), /- The crew stopped and came back 2 times\./);
  assert.equal(ready(night.projects[0])[0].proof, "new hires got through on Python 3.12, 3.13; SonarQube passed");
});

test("it only says it came back when it did, and only as often", () => {
  const night = (kills: number[], restarts: number[], resumed: number[]) => {
    const n = nightOnDisk();
    n.check("app", "3.14");
    n.event(0, "START", null, "started");
    for (const min of kills) n.event(min, "CHAOS", null, "planned kill -9");
    for (const min of restarts) n.event(min, "RESTART", null, `picked up ${NIGHT}: 1 repos`);
    for (const min of resumed) n.event(min, "RESUME", "app", 'continued x after "clone"; skipped 1 finished step(s): clone');
    return letter(readNight(n.input));
  };
  assert.match(night([40], [41], []), /- The crew was killed on purpose 1 time \(`kill -9` at 02:40\)\. It came back 1 time\.\n/);
  assert.match(night([40, 90], [41], [41]), /killed on purpose 2 times \(`kill -9` at 02:40 and 03:30\)\. It came back 1 time and went on with 1 unfinished piece of work at the step that was cut off\.\n/);
  assert.match(night([40], [], []), /killed on purpose 1 time \(`kill -9` at 02:40\)\. It did not come back\.\n/);
});

test("a quiet night is a short letter", () => {
  const n = nightOnDisk();
  n.check("app", "3.14");
  n.event(0, "START", null, "started");
  const text = letter(readNight(n.input));
  assert.match(text, /worked 02:00 to 02:00 IST \(0 s\), still running/);
  assert.match(text, /1 first day at work, in 1 project of yours/);
  assert.match(text, /1 yes · 0 fixed tonight · 0 need you\*\*/);
  assert.match(text, /### What went wrong\n- Nothing\. I checked twice/);
  for (const gone of ["Ready for your review", "First tickets", "Needs you", "Waiting for Tirion", "P.S."]) assert.ok(!text.includes(gone), gone);
  n.event(1, "ERROR", null, "boom");
  assert.doesNotMatch(letter(readNight({ ...n.input, nightId: "night-20261224-0000" })), /hour by hour/, "no events, no diary");
});

test("why a fix is not there yet, in plain words", () => {
  const n = nightOnDisk();
  const failed = (repo: string, fp: string, over: object) => { n.check(repo, "3.14", { status: "fail", cause: "tests-fail", summary: "Its own tests fail.", fingerprint: fp }); n.fix(fp, repo, { status: "needs-you", ...over }); };
  failed("a", "ccccccccccc1", { reason: "none of the 1 tries got a fresh new hire all the way through" });
  failed("b", "ccccccccccc2", { reason: "none of the 4 tries got a fresh new hire all the way through" });
  failed("c", "ccccccccccc3", { reason: "cheat guard" });
  failed("d", "ccccccccccc4", { reason: "Tirion made no change" });
  failed("e", "ccccccccccc5", { reason: "SonarQube's quality gate still fails", pr: { number: 3, url: "https://github.com/me/e/pull/3" } });
  n.check("f", "3.12", { status: "fail", cause: "unknown", summary: "Setup failed for a reason the rules don't know.", mentor: "cause: the lock file is old; fix: code" });
  n.check("g", "3.12", { status: "fail", cause: "network", summary: "Downloads were too slow." });
  n.check("h", "3.12", { findings: [{ kind: "no-setup-steps" }] });
  const text = letter(readNight(n.input));
  for (const line of [
    "**a**: Its own tests fail (Python 3.14). Tirion's one try did not get a new hire through, so this one is yours.",
    "**b**: Its own tests fail (Python 3.14). None of Tirion's 4 tries got a new hire through, so this one is yours.",
    "**c**: Its own tests fail (Python 3.14). Tirion's fix would only have hidden the problem, so the guard refused it.",
    "**d**: Its own tests fail (Python 3.14). Tirion found no safe change, so this one is yours.",
    "**e**: Its own tests fail (Python 3.14). Tirion's fix is not ready: SonarQube's quality gate still fails.",
    "**f**: Setup failed; the Mentor's guess: the lock file is old (Python 3.12).",
    "**g**: The network was too slow for this one, not your fault (Python 3.12). I try again tonight.",
    "**h**: The README gives no commands to run, so I could not check it.",
  ]) assert.ok(text.includes(line), `${line}\n---\n${text}`);
});

test("an old title that was cut in the middle, or says the same twice, reads well", () => {
  const n = nightOnDisk();
  n.check("app", "3.14", { status: "fail", cause: "no-wheel-for-python", fingerprint: "ddddddddddd1" });
  n.fix("ddddddddddd1", "app", { title: "Night Hire: raise a from 1 to 2, raise a from 1 to 2, change numpy to `numpy>=2.1.0", pr: { number: 1, url: "https://github.com/me/app/pull/1" }, provenOn: [image("3.14")] });
  assert.match(letter(readNight(n.input)), /\): raise a from 1 to 2, change numpy to numpy>=2\.1\.0\. New hires got through on Python 3\.14; SonarQube has not answered yet\./);
});

test("two problems of one project are two lines; many errors don't drown the letter", () => {
  const n = nightOnDisk();
  n.check("app", "3.12", { status: "fail", cause: "needs-database", summary: "The app needs a database the README doesn't say how to set up." });
  n.check("app", "3.14", { status: "fail", cause: "too-slow", summary: "A setup step did not finish in its time limit." });
  for (let i = 0; i < 12; i++) n.event(i, "ERROR", null, `boom ${i}`);
  const text = letter(readNight(n.input));
  assert.match(text, /### Needs you \(2\)\n1\. \*\*app\*\*: The app needs a database.*\(Python 3\.12\)\. Say in the README which database it needs and how to create it\.\n2\. \*\*app\*\*: A setup step .*\(Python 3\.14\)/);
  assert.ok(text.includes("boom 7") && !text.includes("boom 8") && text.includes("And 4 more errors, all in the night log."));
  assert.ok(at(0) < at(1));
});

test("the same error many times is one line, with how often and when; GitHub out of reach is said in plain words", () => {
  const n = nightOnDisk();
  n.check("app", "3.14");
  const why = (repo: string) => `The check itself failed: "git clone failed: Cloning into '/home/me/.night-hire/clones/night-20261223-0204-${repo}-3.14-c36'... fatal: unable to access 'https://github.com/me/${repo}/': Couldn't connect to server"`;
  n.event(5, "ERROR", "chat", "The check itself failed: no space left on device");
  for (let i = 0; i < 31; i++) n.event(10 + i, "ERROR", ["app", "chat", "shop"][i % 3], why(["app", "chat", "shop"][i % 3]));
  for (const min of [50, 52]) n.event(min, "ERROR", "shop", `The disk is full: ${"x".repeat(200)}`);
  n.event(60, "ERROR", null, "could not write the letter");
  n.event(61, "ERROR", null, "could not write the letter");
  const text = letter(readNight(n.input));
  assert.ok(text.includes("- 02:05 chat: The check itself failed: no space left on device\n"), text);
  assert.ok(text.includes("- 02:10 to 02:40, 31 times in 3 projects: I could not reach GitHub. That is my side, not yours.\n"), text);
  assert.ok(text.includes(`- 02:50 to 02:52, 2 times in 1 project: The disk is full: ${"x".repeat(142)}…\n`), text);
  assert.ok(text.includes("- 03:00 to 03:01, 2 times: could not write the letter\n"), text);
  assert.ok(!text.includes("more error"));
});

test("the internet was gone for a while: the letter says when, and that nobody's project is to blame", () => {
  const n = nightOnDisk();
  n.check("app", "3.14");
  n.event(1, "START", null, "started: 1 repos");
  n.event(30, "WAIT", null, "no internet: no checks until it is back");
  n.event(50, "WAIT", null, "the internet is back after 20 min");
  n.event(60, "WAIT", null, "round 3 done (0 checks this round, 1 since this process started); watching 1 repos for new commits; next look at 03:10 IST");
  n.event(300, "WAIT", null, "no internet: no checks until it is back");
  const text = letter(readNight(n.input));
  assert.ok(text.includes("- The internet was gone from 02:30 to 02:50. I waited for it, because no project can be set up without it.\n"), text);
  assert.ok(text.includes("- The internet was gone from 07:00 until the end. I waited for it, because no project can be set up without it.\n"), text);
});

test("one pull request and one problem are one line each, not one line for every Python version", () => {
  const n = nightOnDisk(), all = [image("3.12"), image("3.13"), image("3.14")], title = "Night Hire: raise pydantic from 2.10.4 to 2.12.0";
  const pinned = (repo: string, v: string, fp: string, number: number) => {
    n.check(repo, v, { status: "fail", cause: "no-wheel-for-python", summary: "A pinned version has no ready-made build for this Python.", fingerprint: fp });
    n.fix(fp, repo, { title, pr: { number, url: `https://github.com/me/${repo}/pull/${number}` }, provenOn: all, gate: "OK" });
  };
  for (const v of ["3.12", "3.13", "3.14"]) {
    pinned("beacon", v, v === "3.14" ? "bbbbbbbbbbb2" : "bbbbbbbbbbb1", 1);
    n.check("pad", v, { status: "fail", cause: "missing-system-library", summary: "Setup needs the system library `libgomp.so.1`, which a clean machine doesn't have.", fingerprint: "bbbbbbbbbbb3" });
  }
  n.fix("bbbbbbbbbbb3", "pad", { status: "waiting", reason: "no free model quota at the time" });
  pinned("shop", "3.14", "bbbbbbbbbbb4", 4);
  const night = readNight(n.input), text = letter(night), html = page(night);
  assert.deepEqual(night.projects.flatMap(ready).map((r) => `${r.repo} ${r.number}`), ["beacon 1", "shop 4"]);
  assert.ok(text.includes("### Ready for your review (2)\n"), text);
  assert.ok(text.includes("### Waiting for Tirion (1)\nNothing for you to do.\n\n- **pad**: Setup needs the system library `libgomp.so.1`, which a clean machine doesn't have (Python 3.12, 3.13, 3.14). Tirion takes it as soon as it has free quota again.\n"), text);
  assert.ok(text.includes("P.S. 2 of these pull requests share one line: raise pydantic from 2.10.4 to 2.12.0."), text);
  assert.ok(html.includes("Ready for your review (2)") && html.includes("Waiting for Tirion (1)"));
});
