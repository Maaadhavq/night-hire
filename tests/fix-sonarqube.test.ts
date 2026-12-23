// SonarQube's word on a pull request: read only once it has seen the newest commit, and acted on.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-sonar-"));
process.env.NIGHT_HIRE_WORK_DIR = path.join(tmp, "work");
process.env.NIGHT_HIRE_RUNS_DIR = path.join(tmp, "runs");
const { world } = await import("./helpers/world.js");
const { jobIn } = await import("./helpers/job.js");
const { headSha } = await import("../src/fix/job.js");
const { loadRecord } = await import("../src/fix/records.js");
const { gateOf, issuesOf, openIssuesOf, readSonarQube } = await import("../src/fix/sonarqube.js");

const issue = { key: "k", rule: "python:S6903", severity: "CRITICAL", type: "CODE_SMELL", message: "Don't use `utcnow`.", file: "app/jobs.py", line: 42, effortMin: 5 };
/** SonarQube's web API, answering from a table of path -> answer. */
function sonarcloud(answers: Record<string, unknown>) {
  const asked: URL[] = [];
  globalThis.fetch = (async (url: any) => {
    const u = new URL(String(url));
    asked.push(u);
    const answer = answers[u.pathname.replace("/api/", "")];
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer ?? { errors: [{ msg: "not found" }] }), { status: answer ? 200 : 404 });
  }) as any;
  return asked;
}

test("the gate counts only once SonarQube has analysed the pushed commit", async () => {
  const pr = (sha: string, status?: string) => ({ pullRequests: [{ key: "3", status: { qualityGateStatus: "ERROR" }, commit: { sha: "zzz" } }, { key: "7", status: { qualityGateStatus: status }, commit: { sha } }] });
  const asked = sonarcloud({ "project_pull_requests/list": pr("new", "OK") });
  assert.equal(await gateOf("me_shop", 7, "new"), "OK");
  assert.equal(asked[0].searchParams.get("project"), "me_shop");
  assert.equal(await gateOf("me_shop", 7, "newer"), "PENDING", "that was the commit before");
  assert.equal(await gateOf("me_shop", 9, "new"), "NONE", "SonarQube doesn't know this pull request");
  sonarcloud({});
  assert.equal(await gateOf("me_shop", 7, "new"), "NONE", "nor this project");
  sonarcloud({ "project_pull_requests/list": new Error("offline") });
  assert.equal(await gateOf("me_shop", 7, "new"), "PENDING", "no answer is not an answer");
});

test("issues come with their file, line and rule", async () => {
  const asked = sonarcloud({ "issues/search": { issues: [{ key: "k", rule: "python:S6903", severity: "CRITICAL", type: "CODE_SMELL", component: "me_shop:app/jobs.py", line: 42, effort: "5min", message: "Don't use `utcnow`." }] } });
  assert.deepEqual(await issuesOf("me_shop", 7), [issue]);
  assert.deepEqual(["componentKeys", "pullRequest", "resolved"].map((k) => asked[0].searchParams.get(k)), ["me_shop", "7", "false"]);
  sonarcloud({ "issues/search": new Error("offline") });
  assert.deepEqual(await issuesOf("me_shop", 7), []);
});

test("the token goes along when there is one", async () => {
  const sent: unknown[] = [];
  globalThis.fetch = (async (_url: any, init: any) => { sent.push([new Headers(init?.headers).get("authorization"), init?.signal instanceof AbortSignal]); return new Response("{}"); }) as any;
  process.env.SONAR_TOKEN = "t1";
  await gateOf("me_shop", 7, "new");
  delete process.env.SONAR_TOKEN;
  await issuesOf("me_shop", 7);
  assert.deepEqual(sent, [["Bearer t1", true], [null, true]]);
});

test("open issues of a project: bugs and serious ones, each once, the worst first", async () => {
  const one = (k: string, severity: string, effort?: string) => ({ key: k, rule: "r", severity, type: "BUG", message: k, component: "me_shop:src/a:b.py", line: 1, effort });
  const asked: URLSearchParams[] = [];
  globalThis.fetch = (async (url: any) => {
    const q = new URL(String(url)).searchParams;
    asked.push(q);
    return new Response(JSON.stringify({ issues: q.get("types") ? [one("minor", "MINOR", "1h30min"), one("both", "CRITICAL", "2h")] : [one("both", "CRITICAL", "2h"), one("worst", "BLOCKER", "10min")] }));
  }) as any;
  const found = await openIssuesOf("me_shop");
  assert.deepEqual(found.map((i) => [i.key, i.effortMin, i.file]), [["worst", 10, "src/a:b.py"], ["both", 120, "src/a:b.py"], ["minor", 90, "src/a:b.py"]]);
  assert.deepEqual(asked.map((q) => q.get("types") ?? q.get("severities")).sort(), ["BLOCKER,CRITICAL", "BUG,VULNERABILITY"]);
  for (const q of asked) assert.deepEqual([q.get("componentKeys"), q.get("resolved"), q.get("pullRequest")], ["me_shop", "false", null]);
});

const start = async (name: string, fp: string) => {
  const w = world(tmp, name, {});
  const job = await jobIn(w, fp, {}, { pr: { number: 7, url: "u" } });
  return { w, job };
};

test("a clean pull request is done", async () => {
  const { w, job } = await start("clean", "0a0000000001");
  assert.deepEqual(await readSonarQube(job), { next: "go" });
  assert.equal(loadRecord("0a0000000001").gate, "OK");
  assert.ok(w.events.includes("GATE SonarQube gate on PR #7: OK"));
});

test("it asks about the pushed commit, by the project's SonarQube name, and waits for the answer", async () => {
  const { w, job } = await start("waits", "0a0000000002");
  const seen: unknown[] = [];
  const answers = ["PENDING", "PENDING", "OK"];
  (w.ops as any).gate = async (...args: unknown[]) => { seen.push(args); return answers[seen.length - 1]; };
  assert.deepEqual(await readSonarQube(job), { next: "go" });
  assert.deepEqual(seen, Array(3).fill(["o_waits", 7, headSha(job)]));
});

test("SonarQube needs a while: a minute before each look, and ten looks at most", async () => {
  const { w, job } = await start("slow", "0a0000000007");
  const did: string[] = [];
  (w.ops as any).sleep = async (ms: number) => { did.push(`sleep ${ms}`); };
  (w.ops as any).gate = async () => { did.push("look"); return "PENDING"; };
  assert.deepEqual(await readSonarQube(job), { next: "go" });
  assert.deepEqual(did, Array(10).fill(["sleep 60000", "look"]).flat());
  assert.equal(loadRecord("0a0000000007").gate, "PENDING");
});

test("a change to documents only may never get a gate, and that is fine", async () => {
  const { w, job } = await start("docs", "0a0000000003");
  w.gates = Array(9).fill("NONE");
  assert.deepEqual(await readSonarQube(job), { next: "go" });
  assert.equal(w.gates.length, 6, "three looks are enough");
  assert.equal(loadRecord("0a0000000003").gate, "NONE");
});

test("what SonarQube finds goes back to Tirion, word for word, even when the gate is green", async () => {
  const { w, job } = await start("finds", "0a0000000004");
  w.found = [[issue]];
  assert.deepEqual(await readSonarQube(job), { next: "retry" });
  const { by, feedback } = job.state.redos[0];
  assert.equal(by, "sonarqube");
  for (const part of ["app/jobs.py", "line 42", "Don't use `utcnow`.", "python:S6903", "do not silence", "found new problems"]) assert.ok(feedback.includes(part), feedback);
  assert.doesNotMatch(feedback, /gate failed/);
  assert.ok(w.events.some((e) => /^GATE SonarQube gate on PR #7: OK, 1 new issue$/.test(e)), w.events.join("\n"));
});

test("a red gate and several problems are said as they are, and a repair is not a failed try", async () => {
  const { w, job } = await start("several", "0a0000000008");
  job.state.redos = [1, 2, 3, 4, 5].map((i) => ({ sha: `n${i}`, by: "new hires" as const, feedback: "", progress: true }));
  w.gates = ["ERROR"];
  w.found = [[issue, { ...issue, key: "k2", rule: "javascript:S905", severity: "MAJOR", message: "Remove this.", file: "web/app.js", line: 7 }, { ...issue, key: "k3", rule: "docker:S1", severity: "MINOR", message: "Name a user.", file: "Dockerfile", line: undefined as any }]];
  assert.deepEqual(await readSonarQube(job), { next: "retry" });
  const { by, feedback } = job.state.redos.at(-1)!;
  assert.equal(by, "sonarqube");
  assert.ok(feedback.includes("- app/jobs.py, line 42: Don't use `utcnow`. (python:S6903, critical)\n- web/app.js, line 7: Remove this. (javascript:S905, major)\n- Dockerfile: Name a user. (docker:S1, minor)\n"), feedback);
  assert.match(feedback, /quality gate failed/);
  assert.doesNotMatch(feedback, /found new problems/);
  assert.ok(w.events.includes("GATE SonarQube gate on PR #7: ERROR, 3 new issues"), w.events.join("\n"));
  assert.equal(loadRecord("0a0000000008").sonarIssues, 3);
});

test("after two repairs a red gate goes to a person, and small leftovers don't", async () => {
  const repairs = [1, 2].map((i) => ({ sha: `s${i}`, by: "sonarqube" as const, feedback: "", progress: false }));
  const { w, job } = await start("stuck", "0a0000000005");
  job.state.redos = [...repairs];
  w.gates = ["ERROR"];
  w.found = [[issue]];
  const { saveRecord } = await import("../src/fix/records.js");
  saveRecord(job, { pr: job.state.pr });
  assert.deepEqual(await readSonarQube(job), { next: "stop" });
  assert.equal(loadRecord("0a0000000005").status, "needs-you");
  assert.match(w.gh.find((a) => a[1] === "comment")!.join(" "), /not ready/);
  const { w: w2, job: job2 } = await start("small", "0a0000000006");
  job2.state.redos = [...repairs];
  w2.found = [[issue]];
  assert.deepEqual(await readSonarQube(job2), { next: "go" });
});
