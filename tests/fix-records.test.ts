// Which failures the crew takes on, and what it writes down for the morning report.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-records-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world, failure, IMAGE } = await import("./helpers/world.js");
const { jobIn, NIGHT } = await import("./helpers/job.js");
const { saveJson, loadJson } = await import("../src/state.js");
const { resultPath } = await import("../src/runner.js");
const r = await import("../src/fix/records.js");

const file = (name: string) => path.join(process.env.NIGHT_HIRE_WORK_DIR!, "fixes", name);
const said: string[] = [];
const log = (kind: string, msg: string) => { said.push(`${kind} ${msg}`); };
const claim = (repo: string, fp: string, over = {}) => { said.length = 0; return r.claim(failure(repo, fp, NIGHT, over), NIGHT, log); };

test("a new failure is taken on, three per repo and night", () => {
  assert.deepEqual(claim("shop", "b00000000001"), { fp: "b00000000001", record: null });
  assert.ok(claim("shop", "b00000000002") && claim("shop", "b00000000003"));
  assert.equal(claim("shop", "b00000000004"), null);
  assert.ok(claim("other", "b00000000005"));
  assert.equal(r.countFix(NIGHT, "shop", 0), 3);
  assert.equal(r.countFix(NIGHT, "shop", -1), 2, "a fix that waits gives its place back");
  assert.equal(r.countFix(NIGHT, "nobody", -1), 0, "never below zero");
  assert.equal(loadJson(file(`attempts-${NIGHT}.json`), {}).shop, 2, "the count lies next to the records, not in the night's public folder");
});

test("a failure with an open pull request is left alone", () => {
  saveJson(file("b10000000001.json"), { fingerprint: "b10000000001", repo: "pr", pr: { number: 7, url: "u" }, check: r.CHECK, provenOn: [IMAGE("3.14"), IMAGE("3.13")] });
  assert.equal(claim("pr", "b10000000001"), null);
  assert.deepEqual(said, ["SKIP fix b10000000001 already open as PR #7"]);
  // The same project fails on another version the pull request was proven on: same fix, and the report can find it.
  assert.equal(claim("pr", "b10000000002", { image: IMAGE("3.13") }), null);
  assert.deepEqual([loadJson(file("b10000000002.json"), {}).sameAs, loadJson(file("b10000000002.json"), {}).pr.number], ["b10000000001", 7]);
  assert.ok(claim("pr", "b10000000003", { image: IMAGE("3.12") }), "not proven on 3.12: a fix of its own");
});

test("a pull request proven with an older check is proven again", () => {
  saveJson(file("b20000000001.json"), { fingerprint: "b20000000001", repo: "old", pr: { number: 1, url: "u" }, verifiedOn: IMAGE("3.14") });
  assert.equal(claim("old", "b20000000001")!.record.pr.number, 1);
  assert.equal(claim("old", "b20000000002")!.fp, "b20000000001", "another failure on the same version belongs to the same fix");
});

test("what was handed to a person stays with the person; what waited is taken up again", () => {
  saveJson(file("b30000000001.json"), { fingerprint: "b30000000001", repo: "p", status: "needs-you" });
  assert.equal(claim("p", "b30000000001"), null);
  assert.deepEqual(said, ["SKIP fix b30000000001 already handed to you"]);
  saveJson(file("b30000000002.json"), { fingerprint: "b30000000002", repo: "p", status: "waiting" });
  assert.ok(claim("p", "b30000000002"));
});

test("the record of a fix, and the check it fixes, name the pull request", async () => {
  const w = world(tmp, "rec", {});
  const job = await jobIn(w, "b40000000001", { fingerprint: "b40000000009" });
  saveJson(resultPath(job.state.failure.runId), { runId: job.state.failure.runId, repo: "rec", status: "fail" });
  r.saveRecord(job, { sessionId: "sess_1" });
  job.state.proven = { sha: "x", proofs: ["- ok"], provenOn: [IMAGE("3.14")], ms: 5 };
  r.recordPullRequest(job, { number: 9, url: "https://github.com/o/rec/pull/9" }, "Night Hire: raise a");
  const rec = r.loadRecord("b40000000001");
  assert.deepEqual(
    [rec.fingerprint, rec.repo, rec.branch, rec.cause, rec.sessionId, rec.status, rec.pr.number, rec.title, rec.check, rec.verifiedOn, rec.verifyMs],
    ["b40000000001", "rec", job.state.branch, "no-wheel-for-python", "sess_1", "pr-open", 9, "Night Hire: raise a", r.CHECK, IMAGE("3.14"), 5],
  );
  assert.equal(loadJson(resultPath(job.state.failure.runId), {}).pr.number, 9);
  assert.equal(loadJson(resultPath(job.state.failure.runId), {}).fixedBy, "tirion");
  assert.equal(r.loadRecord("b40000000009").sameAs, "b40000000001", "the failure's newer id points to the fix");
});
