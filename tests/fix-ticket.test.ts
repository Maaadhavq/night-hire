// First tickets: one small, real SonarQube problem per project and night, fixed through the same workflow as a failure.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-ticket-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
const { world, setFile, run, noWheel, IMAGE } = await import("./helpers/world.js");
const { NIGHT } = await import("./helpers/job.js");
const { loadRecord } = await import("../src/fix/records.js");
const { pickTicket, ticketId, tryTicket } = await import("../src/fix/ticket.js");

const issue = (over: object = {}) => ({ key: "k1", rule: "python:S6903", severity: "CRITICAL", type: "CODE_SMELL", message: "Don't use `datetime.datetime.utcnow` to create this datetime object.", file: "app/jobs.py", line: 2, effortMin: 5, ...over });
const CODE = "import datetime\nnow = datetime.datetime.utcnow()\n";
const passed = (repo: string) => ({ runId: `${NIGHT}-${repo}-3.14`, repo, image: IMAGE("3.14"), status: "pass" as const, cause: "none", finishedAt: "2026-12-23T00:00:00Z" });
const give = (w: any) => tryTicket(passed(w.name), { nightId: NIGHT, owner: "o", event: w.event }, w.ops);

test("the ticket is the most serious problem that a small change can fix", () => {
  const bug = issue({ key: "bug", rule: "python:S1764", severity: "MAJOR", type: "BUG", effortMin: 2 });
  assert.equal(pickTicket([bug, issue()])!.key, "k1", "critical before major");
  assert.equal(pickTicket([issue(), issue({ key: "b2", type: "BUG", effortMin: 15 })])!.key, "b2", "a bug before a code smell of the same severity");
  assert.equal(pickTicket([issue({ key: "slow", effortMin: 10 }), issue()])!.key, "k1", "then the smaller one");
  for (const no of [
    { rule: "secrets:S6698", severity: "BLOCKER" }, { rule: "docker:S6470" }, { rule: "githubactions:S8541" }, { rule: "pythonsecurity:S8707" },
    { file: "tests/test_power.py" }, { file: "src/app.test.ts" }, { file: "scraper/downloads/a.html" }, { effortMin: 30 }, { severity: "MINOR" }, { severity: "MAJOR" },
  ]) assert.equal(pickTicket([issue(no)]), null, JSON.stringify(no));
  assert.equal(pickTicket([]), null);
  assert.match(ticketId(issue()), /^[0-9a-f]{12}$/);
});

test("a project that sets up fine gets one ticket: fixed by Tirion, proven by new hires, checked by SonarQube", async () => {
  const w = world(tmp, "clean", { "requirements.txt": "a==1\n", "app/jobs.py": CODE });
  w.open = [issue({ key: "s", rule: "secrets:S6698", severity: "BLOCKER", type: "VULNERABILITY", file: "app/config.py", line: 30, message: "Make sure this PostgreSQL password gets changed and removed from the code." }), issue()];
  w.turns = [(dir) => setFile(dir, "app/jobs.py", CODE.replace("utcnow()", "now(datetime.timezone.utc)"))];
  await give(w);
  const fp = ticketId(issue());
  const log = w.events.join("\n");
  assert.match(w.asked[0].task, /app\/jobs\.py, line 2/);
  assert.match(w.asked[0].task, /utcnow/);
  assert.match(w.asked[0].task, /python:S6903/);
  assert.match(log, /^TICKET needs you: SonarQube found 1 secret\(s\) in the code \(app\/config\.py line 30\)/m);
  assert.match(log, /^TICKET first ticket for the new hire: Don't use .*python:S6903, app\/jobs\.py line 2/m);
  assert.equal(w.ran.length, 3, log);
  const create = w.gh.find((a) => a[1] === "create")!;
  assert.match(create[create.indexOf("--title") + 1], /^Night Hire: Don't use .*utcnow/);
  assert.match(create[create.indexOf("--body") + 1], /First ticket.*app\/jobs\.py.*python:S6903/);
  assert.deepEqual([loadRecord(fp).status, loadRecord(fp).gate, loadRecord(fp).ticket.rule], ["pr-open", "OK", "python:S6903"]);
  // Once per project and night.
  await give(w);
  assert.equal(w.asked.length, 1);
});

test("a ticket that breaks the setup goes back to Tirion; silencing the rule is refused", async () => {
  const w = world(tmp, "breaks", { "app/jobs.py": CODE });
  w.open = [issue({ key: "k3" })];
  w.container = (read) => (read("app/jobs.py").includes("import broken") ? { ...noWheel, lastStep: 2 } : run());
  w.turns = [
    (dir) => setFile(dir, "app/jobs.py", CODE.replace("utcnow()", "utcnow()  # NOSONAR")),
    (dir) => setFile(dir, "app/jobs.py", CODE.replace("utcnow()", "now(datetime.timezone.utc)")),
  ];
  await give(w);
  assert.match(w.asked[1].task, /silences a check/);
  assert.ok(w.gh.some((a) => a[1] === "create"), w.events.join("\n"));
  const w2 = world(tmp, "breaks2", { "app/jobs.py": CODE });
  w2.open = [issue({ key: "k4" })];
  w2.container = w.container;
  w2.turns = [(dir) => setFile(dir, "app/jobs.py", `import broken\n${CODE}`), (dir) => setFile(dir, "app/jobs.py", CODE.replace("utcnow()", "now(datetime.timezone.utc)"))];
  await give(w2);
  assert.match(w2.asked[1].task, /broke the setup/);
  assert.ok(w2.gh.some((a) => a[1] === "create"), w2.events.join("\n"));
});

test("a killed crew goes on with the ticket, and a ticket is no excuse to skip a failed setup", async () => {
  const w = world(tmp, "killed", { "app/jobs.py": CODE });
  w.open = [issue({ key: "k5" })];
  w.turns = [(dir) => setFile(dir, "app/jobs.py", CODE.replace("utcnow()", "now(datetime.timezone.utc)"))];
  let alive = true;
  w.die = (now) => { if (alive && now === "container 2") { alive = false; throw new Error("kill -9"); } };
  await give(w).catch(() => {});
  await give(w);
  assert.deepEqual([w.asked.length, w.ran.length, w.prs.length], [1, 3, 1], w.events.join("\n"));
  const { claim } = await import("../src/fix/records.js");
  const { failure } = await import("./helpers/world.js");
  assert.ok(claim(failure("killed", "0b0000000001", NIGHT), NIGHT, () => {}), "the open ticket doesn't fix the setup");
});

test("nothing to do for a failed check, a project SonarQube doesn't know, or one without small problems", async () => {
  const w = world(tmp, "quiet", {});
  await tryTicket({ ...passed("quiet"), status: "fail" }, { nightId: NIGHT, owner: "o", event: w.event }, w.ops as any);
  await give(w);
  assert.deepEqual([w.asked.length, w.gh.length, w.events.length], [0, 0, 0]);
});
