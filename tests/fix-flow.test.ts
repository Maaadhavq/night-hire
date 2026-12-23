// The fix flow is one Omega workflow: branch -> tirion -> guard -> new_hires -> pull_request -> sonarqube, with loops
// back to tirion. These tests cut it off at the worst moments and check that nothing finished is done twice.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-flow-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(tmp, "journal");
process.env.NIGHT_HIRE_TIRION_BUDGET = "99";
const { world, failure, setFile, run, noWheel, IMAGE } = await import("./helpers/world.js");
const { tryFix } = await import("../src/fixer.js");
const { loadJson } = await import("../src/state.js");

const NIGHT = "night-20261224-0200";
const record = (fp: string) => loadJson(path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", `${fp}.json`), {}) as any;
const fixed = (dir: string) => setFile(dir, "requirements.txt", "pydantic==2.12.0\n");
const creates = (w: any) => w.gh.filter((a: string[]) => a[1] === "create").length;

/** A project whose old pin fails on every version until Tirion raises it. */
function oldPin(name: string) {
  const w = world(tmp, name, { "requirements.txt": "pydantic==2.10.4\n" });
  w.container = (read) => (read("requirements.txt").includes("2.12.0") ? run() : noWheel);
  w.turns = [fixed, fixed];
  return w;
}
const fix = (w: any, fp: string, over = {}) => tryFix(failure(w.name, fp, NIGHT, over), { nightId: NIGHT, owner: "o", event: w.event }, w.ops as any);

// moment -> [Tirion sessions, container runs that finished, in both lives together]
const MOMENTS: Record<string, [number, number]> = {
  "before tirion": [1, 3],
  "after tirion": [2, 3], // the edit was not committed yet, so it is thrown away and made again
  "container 1": [1, 3],
  "container 2": [1, 3],
  "container 3": [1, 3],
  push: [1, 3],
  "before create": [1, 3],
  "after create": [1, 3],
  gate: [1, 3],
};
Object.entries(MOMENTS).forEach(([moment, [sessions, runs]], i) => {
  test(`cut off at "${moment}", the fix goes on where it stopped and nothing finished is done twice`, async () => {
    const w = oldPin(`cut-${i}`);
    const fp = `a0000000000${i.toString(16)}`;
    let alive = true;
    w.die = (now) => {
      if (alive && now === moment) {
        alive = false;
        throw new Error("kill -9");
      }
    };
    await fix(w, fp).catch(() => {}); // the first life
    assert.equal(alive, false, `the flow never reached "${moment}":\n${w.events.join("\n")}`);
    assert.notEqual(record(fp).gate, "OK");
    await fix(w, fp); // the next life picks it up
    const log = w.events.join("\n");
    assert.equal(record(fp).status, "pr-open", log);
    assert.equal(record(fp).gate, "OK", log);
    assert.equal(w.asked.length, sessions, log);
    assert.equal(w.ran.length, runs, `each version is proven once: ${w.ran.join(", ")}\n${log}`);
    assert.equal(w.prs.length, 1);
    assert.match(log, /^RESUME /m);
    // A third call finds the open pull request and does nothing.
    const before = [w.asked.length, w.ran.length, creates(w)];
    await fix(w, fp);
    assert.deepEqual([w.asked.length, w.ran.length, creates(w)], before);
  });
});

/** Runs a fix until the first new hire starts, and dies there. */
async function cutAtFirstHire(w: any, fp: string) {
  let alive = true;
  w.die = (now: string) => { if (alive && now === "container 1") { alive = false; throw new Error("kill -9"); } };
  await fix(w, fp).catch(() => {});
}

test("the log says which step was cut off, and what is already done", async () => {
  const w = oldPin("words");
  await cutAtFirstHire(w, "b00000000004");
  await fix(w, "b00000000004");
  assert.ok(w.events.includes("ERROR fix b00000000004, step new_hires: kill -9"), w.events.join("\n"));
  assert.ok(w.events.includes('RESUME continued the fix b00000000004 after "guard"; skipped 3 finished step(s): branch, tirion, guard'), w.events.join("\n"));
});

test("a project that moved on in the meantime, or another night: the fix starts new", async () => {
  const w = oldPin("moved");
  await cutAtFirstHire(w, "b00000000005");
  const seed = path.join(tmp, "moved-seed");
  setFile(seed, "note.txt", "somebody else was at work\n");
  for (const args of [["add", "."], ["commit", "-q", "-m", "second"], ["push", "-q", path.join(tmp, "moved.git"), "main"]]) assert.equal(spawnSync("git", args, { cwd: seed }).status, 0);
  await fix(w, "b00000000005");
  assert.ok(!w.events.some((e) => e.startsWith("RESUME")), w.events.join("\n"));
  assert.deepEqual([w.asked.length, record("b00000000005").gate], [2, "OK"], w.events.join("\n"));
  assert.equal(w.file("night-hire/moved/b00000000005", "note.txt"), "somebody else was at work\n", "from the project as it is now");
  const w2 = oldPin("next-night");
  await cutAtFirstHire(w2, "b00000000006");
  await tryFix(failure("next-night", "b00000000006", "night-20261225-0200"), { nightId: "night-20261225-0200", owner: "o", event: w2.event }, w2.ops as any);
  assert.ok(!w2.events.some((e) => e.startsWith("RESUME")), w2.events.join("\n"));
  assert.equal(record("b00000000006").gate, "OK", w2.events.join("\n"));
});

test("SonarQube's findings on the pull request go back to Tirion, and new hires try the repaired branch again", async () => {
  const w = oldPin("sonar-loop");
  w.gates = ["ERROR", "OK"];
  w.found = [[{ key: "k1", rule: "python:S6903", severity: "CRITICAL", type: "CODE_SMELL", message: "Don't use `datetime.datetime.utcnow` to create this datetime object.", file: "app.py", line: 12, effortMin: 5 }], []];
  w.turns = [fixed, (dir) => setFile(dir, "app.py", "# repaired\n")];
  await fix(w, "b00000000001");
  assert.equal(w.asked.length, 2, w.events.join("\n"));
  assert.match(w.asked[1].task, /python:S6903/);
  assert.match(w.asked[1].task, /app\.py/);
  assert.match(w.asked[1].task, /line 12/);
  assert.match(w.asked[1].task, /utcnow/);
  assert.equal(w.ran.length, 6, "all three versions again: the branch changed");
  assert.equal(creates(w), 1);
  assert.ok(w.gh.some((a) => a[1] === "edit"), "the description says what was proven last");
  assert.equal(record("b00000000001").gate, "OK");
  assert.ok(w.events.some((e) => /^GATE .*ERROR/.test(e)) && w.events.some((e) => /^GATE .*OK/.test(e)), w.events.join("\n"));
});

test("when SonarQube still says no after two repairs, the pull request says so and a person takes over", async () => {
  const w = oldPin("sonar-stuck");
  const issue = { key: "k2", rule: "python:S1764", severity: "MAJOR", type: "BUG", message: "Correct one of the identical sub-expressions.", file: "app.py", line: 3, effortMin: 2 };
  w.gates = ["ERROR", "ERROR", "ERROR"];
  w.found = [[issue], [issue], [issue]];
  let n = 0;
  const poke = (dir: string) => setFile(dir, "app.py", `# try ${++n}\n`);
  w.turns = [fixed, poke, poke, poke];
  await fix(w, "b00000000002");
  assert.equal(w.asked.length, 3, "one fix and two repairs");
  const comment = w.gh.find((a) => a[1] === "comment");
  assert.ok(comment && /not ready/i.test(comment[comment.indexOf("--body") + 1]), JSON.stringify(w.gh));
  assert.equal(record("b00000000002").gate, "ERROR");
  assert.equal(record("b00000000002").status, "needs-you");
});

test("a fix that breaks another version goes back to Tirion before any pull request opens", async () => {
  const w = oldPin("breaks-312");
  w.container = (read, image) => {
    const req = read("requirements.txt");
    if (image === IMAGE("3.12")) return req.includes("2.12.0") && !req.includes("extra") ? noWheel : run();
    return req.includes("2.12.0") ? run() : noWheel;
  };
  w.turns = [fixed, (dir) => setFile(dir, "requirements.txt", "pydantic==2.12.0\nextra==1.0\n")];
  await fix(w, "b00000000003");
  assert.equal(w.asked.length, 2, w.events.join("\n"));
  assert.match(w.asked[1].task, /broke python:3\.12-slim/);
  assert.equal(creates(w), 1);
  assert.deepEqual(record("b00000000003").provenOn.length, 3);
});
