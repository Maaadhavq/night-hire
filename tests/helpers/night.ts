// A finished night on disk, for the morning letter: results, fix records and a night log with fixed times.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const NIGHT = "night-20261223-0204";
export const image = (v: string) => (v === "22" ? "docker.io/library/node:22-slim" : `docker.io/library/python:${v}-slim`);
/** 02:00 IST on 23 Dec 2026, plus some minutes. */
export const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 20, 30) + min * 60_000).toISOString();

export function nightOnDisk() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nh-letter-"));
  const runsDir = path.join(tmp, "runs"), workDir = path.join(tmp, "work"), dir = path.join(runsDir, NIGHT);
  for (const d of [dir, path.join(workDir, "results"), path.join(workDir, "fixes")]) fs.mkdirSync(d, { recursive: true });
  let seq = 0;
  const write = (file: string, data: unknown) => fs.writeFileSync(path.join(workDir, file), JSON.stringify(data));
  return {
    runsDir, workDir, input: { nightId: NIGHT, runsDir, workDir },
    file: (name: string) => path.join(dir, name),
    event(min: number, kind: string, repo: string | null, msg: string, data?: unknown) {
      fs.appendFileSync(path.join(dir, "events.jsonl"), `${JSON.stringify({ seq: ++seq, ts: at(min), kind, repo, step: null, msg, data, prev: "" })}\n`);
    },
    check(repo: string, v: string, over: object = {}, round = "") {
      write(`results/${NIGHT}-${repo}-${v}${round}.json`, { runId: `${NIGHT}-${repo}-${v}${round}`, repo, image: image(v), status: "pass", cause: "none", summary: "A new hire could set it up.", findings: [], durationMs: 20_000, finishedAt: at(10), ...over });
    },
    fix(fingerprint: string, repo: string, over: object = {}) {
      write(`fixes/${fingerprint}.json`, { fingerprint, repo, status: "pr-open", ...over });
    },
    write,
  };
}

const NO_WHEEL = { status: "fail", cause: "no-wheel-for-python", confident: true, summary: "A pinned version of pydantic-core has no ready-made build for this Python." };

/** One night with a bit of everything. */
export function busyNight() {
  const n = nightOnDisk();
  for (const v of ["3.12", "3.13", "3.14"]) n.check("job-finder", v, { ready: "the app answered on port 8501" });
  n.check("sensor-dashboard", "22", { durationMs: 131_000 });
  n.check("beacon", "3.14", { ...NO_WHEEL, fingerprint: "aaaaaaaaaaa1" });
  n.check("beacon", "3.12");
  n.fix("aaaaaaaaaaa1", "beacon", { title: "Night Hire: raise pydantic from 2.10.4 to 2.12.0, change pandas to `pandas>=2.0.0,<3`", pr: { number: 1, url: "https://github.com/me/beacon/pull/1" }, provenOn: [image("3.14"), image("3.12"), image("3.13")], gate: "OK" });
  n.check("shop", "3.14", { ...NO_WHEEL, fingerprint: "aaaaaaaaaaa2" });
  n.fix("aaaaaaaaaaa2", "shop", { title: "Night Hire: raise pydantic from 2.10.4 to 2.12.0", pr: { number: 4, url: "https://github.com/me/shop/pull/4" }, provenOn: [image("3.14")], gate: "NONE" });
  n.check("quiz", "22", { status: "fail", cause: "no-setup-steps", confident: true, summary: "The README never says how to install or run the project.", fingerprint: "aaaaaaaaaaa3", findings: [{ kind: "no-setup-steps" }] });
  n.fix("aaaaaaaaaaa3", "quiz", { status: "waiting", reason: "no free model quota at the time" });
  n.check("chat", "3.14", { status: "fail", cause: "needs-secret", confident: true, summary: "The app needs a key or a setting the README doesn't explain.", fingerprint: "aaaaaaaaaaa4" });
  n.write(`fixes/tickets-${NIGHT}.json`, { "job-finder": "aaaaaaaaaaa5", "sensor-dashboard": "none" });
  n.fix("aaaaaaaaaaa5", "job-finder", { title: "Night Hire: x", pr: { number: 9, url: "https://github.com/me/job-finder/pull/9" }, gate: "OK", ticket: { message: "Don't use `utcnow`.", rule: "python:S6903", file: "jobs.py", line: 42 } });
  n.event(4, "START", null, `started ${NIGHT}: 6 repos`);
  n.event(5, "RESULT", "job-finder", "pass on python:3.14-slim");
  n.event(6, "RESULT", "beacon", "fail: no-wheel-for-python on python:3.14-slim");
  n.event(7, "FIX", "beacon", "Tirion is fixing aaaaaaaaaaa1: A pinned version");
  n.event(9, "FIX", "beacon", "Tirion gets another try at aaaaaaaaaaa1, with what the last new hire hit");
  n.event(11, "PR", "beacon", "opened https://github.com/me/beacon/pull/1 for aaaaaaaaaaa1: raise pydantic from 2.10.4 to 2.12.0");
  n.event(12, "GATE", "beacon", "SonarQube gate on PR #1: OK");
  n.event(15, "TICKET", "job-finder", "first ticket for the new hire: Don't use `utcnow`. (python:S6903, jobs.py line 42)", { issue: {} });
  n.event(20, "FIX", "quiz", "gemini-3.5-flash-lite's free quota for today is used up; Tirion continues on the next model");
  n.event(30, "TICKET", "shop", "needs you: SonarQube found 1 secret(s) in the code (app/config.py line 30)", { secrets: [{ file: "app/config.py", line: 30, message: "x" }] });
  n.event(82, "CHAOS", null, "planned kill -9 #1 at 03:22:00 IST");
  n.event(83, "RESTART", null, "shift process ended (exit 137); supervisor restarts it in 10 s");
  n.event(83, "RESTART", null, `picked up ${NIGHT}: 6 repos`);
  n.event(83, "RESUME", "beacon", 'continued x after "plan"; skipped 3 finished step(s): clone, read, plan');
  n.event(170, "CHAOS", null, "planned kill -9 #2 at 04:50:00 IST");
  n.event(171, "RESTART", null, `picked up ${NIGHT}: 6 repos`);
  n.event(200, "ERROR", "chat", "git clone failed: timeout");
  n.event(394, "END", null, `shift ${NIGHT} ended after 9 checks`);
  return n;
}
