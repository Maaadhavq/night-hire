// Fix mode: after a failed check, Tirion fixes it on a branch, the cheat guard checks the diff, a second fresh new hire
// must succeed, then a pull request opens and SonarQube's gate is read. Never merges. Every step is safe to repeat.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT, GH } from "./bins.js";
import { workDir } from "./paths.js";
import { saveJson, loadJson } from "./state.js";
import { postgresFor } from "./readme.js";
import { outcome, runInContainer, pickImages, type RunOpts, type RunResult } from "./podman.js";
import { checkFix } from "./guard.js";
import { diagnose, type Diagnosis } from "./diagnose.js";
import { runTirionFix, type RunTirionFixOptions, type RunTirionFixResult } from "./worker.js";
import { resultPath, checkpointPath, type CheckResult } from "./runner.js";
import { ATTEMPT_SEC, ENV_EXAMPLES, README_NAMES, attemptWords, langOf, planScript, planSteps, type EventFn, type Plan } from "./tools.js";
import { factsFor, type FactOps } from "./facts.js";
import { lastResult } from "./shift.js";

export interface FixOps extends FactOps {
  sh: (cmd: string, args: string[], cwd?: string) => { code: number; out: string };
  tirion: (o: RunTirionFixOptions) => Promise<RunTirionFixResult>;
  run: (o: RunOpts) => Promise<RunResult>;
  gate: (repo: string, pr: number) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
}

const defaultOps: FixOps = {
  sh: (cmd, args, cwd) => {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 300_000, env: { ...process.env, GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "" } });
    return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
  },
  tirion: runTirionFix,
  run: runInContainer,
  gate: async (repo, pr) => {
    try {
      const headers: Record<string, string> = process.env.SONAR_TOKEN ? { Authorization: `Bearer ${process.env.SONAR_TOKEN}` } : {};
      const res = await fetch(`https://sonarcloud.io/api/qualitygates/project_status?projectKey=Maaadhavq_${repo}&pullRequest=${pr}`, { headers });
      const j: any = await res.json();
      return j?.projectStatus?.status ?? "PENDING";
    } catch {
      return "PENDING";
    }
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/**
 * How strict the new hire's check is. Raised when it gets stricter, so an open pull request that was proven with an
 * older check is proven again. 2: the app has to open a port, and a README that asks for PostgreSQL gets a real one.
 */
const CHECK = 2;
/** Tirion sessions for one failure: two without progress end it, and never more than this many. */
const MAX_ATTEMPTS = 5;
const FIXES_PER_REPO = 3;

/** What to tell Tirion for each kind of failure the Mentor names. */
const ADVICE: Record<string, string> = {
  "no-wheel-for-python":
    "A pinned package has no ready-made build (wheel) for this Python version, so pip tries to compile it and fails. " +
    "Raise that pin, and only the pins that must move with it, to the oldest release that supports this Python version " +
    "(look in requirements*.txt, pyproject.toml and setup.py).",
  "module-not-found":
    "The code imports a module that the dependency files do not list. Add its package to requirements.txt (or pyproject.toml), in that file's own style.",
  "command-not-found":
    "Say in the README, before the step that needs it, how to install or create it on Linux and macOS. If the command is " +
    "Windows-only (`py`, `venv\\Scripts\\activate`), keep it and add the Linux and macOS form next to it.",
  "missing-system-library":
    "Setup needs a system library a clean machine does not have. Add the command that installs it " +
    "(for Debian or Ubuntu, `sudo apt-get install -y ...`) to the README, before the step that needs it.",
  "tests-fail":
    "The project installs, but its own test command fails on a clean machine. The usual reason is a package without an " +
    "upper limit that moved to a new major version: give it one in the requirements file (for example `name>=2.0,<3`). Do not change code or tests.",
  "no-setup-steps":
    "Read the project's files to find out how it is installed and started, then add a short Setup section to README.md " +
    "(create the file if there is none) with those commands in one fenced bash block, from the install to the command that " +
    "starts it. Add at most one sentence on what the project is, and nothing you cannot see in the files.",
  "port-never-opened":
    "The app never started listening. Make the README's run command work for a fresh clone; document any setting it needs, with a safe local default.",
};

const shortName = (image: string) => image.split("/").pop() ?? image;
const tagOf = (image: string) => (image.split(":").pop() ?? "").replace("-slim", "");
const pythonOf = (image: string) => /python:(\d+\.\d+)/.exec(image)?.[1];
const seconds = (run: RunResult) => `${Math.round(run.durationMs / 1000)} s`;
const machine = (image: string) =>
  langOf(image) === "node" ? "a clean Debian machine with Node 22 and npm, and no Python" : `a clean Debian machine with Python ${pythonOf(image) ?? "3"} and pip, and no Node`;

export function fixTask(owner: string, r: CheckResult, errTail: string, feedback: string, facts: string[] = []): string {
  return [
    `Fix the repository ${owner}/${r.repo} so a newcomer can set it up by following its README on a clean Linux machine.`,
    `A brand-new new hire followed the README on ${machine(r.image)} and ${r.cause === "no-setup-steps" ? "found no commands to follow" : `got stuck at setup step ${r.failedStep ?? "?"}`}.`,
    `Diagnosis: ${r.cause}. ${r.summary ?? ""}`,
    ADVICE[r.cause ?? ""] ?? "Make the README's setup steps work as written.",
    r.mentor ? `Mentor's note: ${r.mentor}` : "",
    facts.length ? `Facts, checked just now: ${facts.join("; ")}. Use them.` : "",
    errTail ? `The end of the error output:\n${errTail}` : "",
    feedback,
    "Rules: make the smallest change that fixes it, and change nothing the fix does not need (do not raise other pins). " +
      "Exact pins stay exact (`==`). Never drop or rewrite a comment, and never write a claim you cannot see in the files. " +
      "Never delete a documented step (add an alternative instead). Never add `|| true` or `--force`. " +
      "Never stub or remove a package. Never touch tests. You cannot run commands or reach the network here: decide from " +
      "the error and the files, edit the files, then stop.",
  ].filter(Boolean).join("\n\n");
}

/** Why a changed README can't be verified, or null: it must give a new hire at least one setup command, and no fewer than before. */
export function stepCheck(before: number, after: number): string | null {
  if (after === 0) return `the changed README gives a new hire no setup commands to run (it gave ${before} before).`;
  if (after < before) return `the changed README gives a new hire ${after} setup commands; it gave ${before} before.`;
  return null;
}

/** Models Tirion fixes with, in order (NIGHT_HIRE_FIX_MODELS overrides). Each has a free daily quota of its own. */
export const fixModels = () =>
  (process.env.NIGHT_HIRE_FIX_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3-flash-preview").split(",").map((m) => m.trim()).filter(Boolean);

/** True when a model stopped on its free DAILY quota (a per-minute limit just waits and isn't this). */
export function dailyQuotaUsedUp(text: string): boolean {
  const quota = /RESOURCE_EXHAUSTED|exceeded your current quota|quota exceeded/i.test(text);
  const daily = /PerDay|per.?day|retry in \d+\s*h|limit:\s*(500|1000|1500)\b/i.test(text);
  return quota && daily && !/PerMinute|per.?minute/i.test(text);
}

/** Seconds to wait after a per-minute limit ("wait 58s, then retry"), or null when the stop was something else. */
export function perMinuteWait(text: string): number | null {
  if (!/RESOURCE_EXHAUSTED|exceeded your current quota|rate.?limit|\b429\b/i.test(text) || dailyQuotaUsedUp(text)) return null;
  const m = /(?:wait|retry in)\s+(\d+(?:\.\d+)?)\s*s/i.exec(text);
  return Math.min(120, Math.ceil(m ? Number(m[1]) : 60) + 5);
}

/** True when the provider was too busy to answer (Tirion had already retried by itself). */
export const overloaded = (text: string) => /high demand|overloaded|UNAVAILABLE|server error|\b50[023]\b/i.test(text);

/**
 * Models that take a break, and until when. Not for the whole night: on 23 Dec a model that had said "retry in 14 h"
 * answered again after 3 hours.
 */
const restFile = (nightId: string) => path.join(workDir, "fixes", `quota-${nightId}.json`);
const resting = (nightId: string, model: string) => (Number((loadJson(restFile(nightId), {}) as any)[model]) || 0) > Date.now();
const rest = (nightId: string, model: string, minutes: number) =>
  saveJson(restFile(nightId), { ...(loadJson(restFile(nightId), {}) as object), [model]: Date.now() + minutes * 60_000 });

const explainRun = (repo: string, run: RunResult): Diagnosis =>
  diagnose({ repo, step: String(run.lastStep), stdoutTail: run.stdoutTail, stderrTail: run.stderrTail, errors: run.errors, timedOut: run.timedOut || run.exitCode === 124 });

/** A failed fresh new hire whose output reads as a network problem (not the fix's fault). */
export const networkHiccup = (repo: string, run: RunResult): boolean => explainRun(repo, run).cause === "network";

/** At most this many Tirion sessions per night, to stay inside the free model quota. */
export const tirionBudget = () => Number(process.env.NIGHT_HIRE_TIRION_BUDGET ?? 18);
function takeTirionSession(nightId: string): boolean {
  const file = path.join(workDir, "fixes", `tirion-budget-${nightId}.json`);
  const used = Number((loadJson(file, { used: 0 }) as any).used) || 0;
  if (used >= tirionBudget()) return false;
  saveJson(file, { used: used + 1 });
  return true;
}

const fixRecordPath = (fp: string) => path.join(workDir, "fixes", `${fp}.json`);
const attemptsPath = (nightId: string) => path.join(workDir, "fixes", `attempts-${nightId}.json`);

/** Our unmerged pull request that was proven on this image: until it is merged, the default branch fails the same way. */
function openFixFor(repo: string, image: string): any {
  const dir = path.join(workDir, "fixes");
  if (!fs.existsSync(dir)) return null;
  for (const f of fs.readdirSync(dir).filter((x) => /^[0-9a-f]{12}\.json$/.test(x))) {
    const rec: any = loadJson(path.join(dir, f), null);
    if (rec?.repo === repo && rec.pr && (rec.provenOn ?? [rec.verifiedOn]).includes(image)) return rec;
  }
  return null;
}

/** One failure being fixed: its clone, its branch, and what the crew followed before the fix. */
interface Job {
  r: CheckResult;
  nightId: string;
  owner: string;
  ops: FixOps;
  log: (kind: string, msg: string, data?: unknown) => void;
  fp: string;
  branch: string;
  base: string;
  dir: string;
  baseSha: string;
  defaultBranch: string;
  record: any;
  save: (patch: object) => void;
}

const git = (job: Job, ...args: string[]) => job.ops.sh(GIT, args, job.dir);
const fileAt = (job: Job, rev: string, name: string) => {
  const s = git(job, "show", `${rev}:${name}`);
  return s.code === 0 ? s.out : "";
};
const readmeAt = (job: Job, rev: string, files: string[]) => {
  const name = README_NAMES.find((n) => files.includes(n));
  return name ? fileAt(job, rev, name) : "";
};
const filesAt = (job: Job, rev: string) => git(job, "ls-tree", "--name-only", rev).out.split("\n").map((x) => x.trim()).filter(Boolean);

/** The second new hire plans exactly as the first did, from the README as it is in one commit. */
function planAt(job: Job, rev: string): { plan: Plan; database: string } {
  const files = filesAt(job, rev);
  const readme = readmeAt(job, rev, files);
  const example = ENV_EXAMPLES.find((n) => files.includes(n));
  return { plan: planSteps(readme, files, langOf(job.r.image)), database: postgresFor(readme, example ? fileAt(job, rev, example) : "") };
}

/** Facts about a failure on the branch as it is now, with the project's requirements files and the ones its steps install. */
async function lookUp(job: Job, plan: Plan, cause: string, output: string): Promise<string[]> {
  const files = Object.fromEntries(filesAt(job, "HEAD").filter((f) => /^requirements[\w.-]*\.txt$/.test(f)).map((f) => [f, fileAt(job, "HEAD", f)]));
  const installed = plan.steps.flatMap((s) => [...s.command.matchAll(/(?:-r|--requirement)[\s=]+(?:\.\/)?(\S+)/g)].map((m) => m[1]));
  const facts = await factsFor({ cause, output, requirements: files["requirements.txt"] ?? "", py: pythonOf(job.r.image), files, installed }, job.ops);
  if (facts.length) job.log("FIX", `looked up for Tirion: ${facts.join("; ")}`);
  return facts;
}

/** A brand-new new hire on one commit and one image, in a fresh copy. A dropped connection gets one more try. */
async function newHire(job: Job, rev: string, image: string, label: string): Promise<{ run: RunResult; plan: Plan }> {
  const { plan, database } = planAt(job, rev);
  const copy = path.join(job.base, "verify");
  const go = async (suffix: string) => {
    fs.rmSync(copy, { recursive: true, force: true });
    job.ops.sh(GIT, ["clone", "-q", job.dir, copy]);
    job.ops.sh(GIT, ["-C", copy, "checkout", "-q", "--detach", rev === "HEAD" ? git(job, "rev-parse", "HEAD").out.trim() : rev]);
    return job.ops.run({ image, runId: `verify-${job.fp}-${label}-${tagOf(image)}${suffix}`, repoDir: copy, script: planScript(plan), timeoutSec: ATTEMPT_SEC, database });
  };
  let run = await go("");
  if (!outcome(run).ok && networkHiccup(job.r.repo, run)) {
    job.log("VERIFY", `the new hire on ${shortName(image)} hit a network hiccup; trying once more in a minute`);
    await job.ops.sleep(60_000);
    run = await go("-retry");
  }
  return { run, plan };
}

/** How many of the README's steps were still to go when a new hire stopped: fewer means they got further. */
const stepsLeft = (plan: Plan, step: number) => plan.steps.length - step;

/** How far the project gets on an image without the fix: tonight's own check of the same commit, else a new hire now. */
async function withoutFix(job: Job, image: string): Promise<{ ok: boolean; left: number }> {
  const before = planAt(job, job.baseSha).plan;
  const known = lastResult(job.nightId, job.r.repo, tagOf(image));
  if (known?.commit && job.baseSha.startsWith(known.commit) && known.status !== "error" && known.cause !== "network") {
    return { ok: known.status === "pass", left: stepsLeft(before, Number(known.failedStep ?? 0)) };
  }
  const { run, plan } = await newHire(job, job.baseSha, image, "before");
  const ok = outcome(run).ok;
  job.log("VERIFY", `without the fix, a new hire on ${shortName(image)}: ${attemptWords(run)}`);
  return { ok, left: stepsLeft(plan, run.lastStep) };
}

const CONTINUE = "The limit has passed. Go on where you stopped, finish the change, then stop.";
const NUDGE = "Nobody is awake to give that permission. You cannot run commands or reach the network here. Make the change by editing the files, then stop.";

/** One Tirion session on the branch, carried over per-minute limits. Null when no model can take it right now. */
async function askTirion(job: Job, task: string): Promise<RunTirionFixResult | null> {
  for (const model of fixModels()) {
    if (resting(job.nightId, model)) continue;
    const ask = (text: string, resume?: string) => job.ops.tirion({ worktreeDir: job.dir, task: text, timeoutSec: 1200, model, ...(resume ? { resume } : {}) });
    let t = await ask(task);
    let waits = 0;
    let nudges = 0;
    while (t.status !== "succeeded" && t.sessionId.startsWith("sess_")) {
      const wait = perMinuteWait(t.stdoutTail);
      if (wait !== null && waits < 8) {
        waits++;
        job.log("FIX", `${model}'s per-minute limit: waiting ${wait} s, then the same Tirion session goes on`);
        await job.ops.sleep(wait * 1000);
        t = await ask(CONTINUE, t.sessionId);
      } else if (/requested permission/i.test(t.stdoutTail) && nudges < 2) {
        nudges++;
        job.log("FIX", "Tirion asked for a permission nobody is awake to give: refused, and told to go on by editing files only");
        t = await ask(NUDGE, t.sessionId);
      } else {
        break;
      }
    }
    if (t.status !== "succeeded" && dailyQuotaUsedUp(t.stdoutTail)) {
      rest(job.nightId, model, 120);
      job.log("FIX", `${model}'s free quota for today is used up; Tirion continues on the next model`);
    } else if (t.status !== "succeeded" && overloaded(t.stdoutTail)) {
      rest(job.nightId, model, 30);
      job.log("FIX", `${model} is overloaded right now; Tirion continues on the next model`);
    } else {
      return t;
    }
  }
  return null;
}

const withoutKeys = (s: string) => s.replace(/(AQ\.|AIza|github_pat_|ghp_)[\w.-]+/g, "[key]");

/** No free model right now: the fix waits for this repo's next check and doesn't count as tried. */
function wait(job: Job): false {
  job.log("FIX", `no free model can take ${job.fp} right now; it is tried again with this repo's next check`);
  job.save({ status: "waiting", reason: "no free model quota at the time" });
  const attempts: Record<string, number> = loadJson(attemptsPath(job.nightId), {});
  saveJson(attemptsPath(job.nightId), { ...attempts, [job.r.repo]: Math.max(0, (attempts[job.r.repo] ?? 1) - 1) });
  return false;
}

/** Tirion's turn: it edits the branch and the crew commits what it left. False when there is nothing to check. */
async function edit(job: Job, attempt: number, task: string): Promise<boolean> {
  const { fp, r } = job;
  if (fixModels().every((m) => resting(job.nightId, m))) return wait(job);
  if (!takeTirionSession(job.nightId)) {
    job.log("FIX", `Tirion's budget for tonight (${tirionBudget()} sessions) is used up; ${fp} goes to the morning report`);
    job.save({ status: "needs-you", reason: "Tirion budget for the night used up" });
    return false;
  }
  job.log("FIX", attempt === 1 ? `Tirion is fixing ${fp}: ${r.summary ?? r.cause}` : `Tirion gets another try at ${fp}, with what the last new hire hit`);
  const headBefore = git(job, "rev-parse", "HEAD").out.trim();
  const t = await askTirion(job, task);
  if (!t) return wait(job);
  const said = withoutKeys(t.stdoutTail);
  job.save({ sessionId: t.sessionId, tirionStatus: t.status, attempt, tirionTail: said.slice(-800) });
  if (t.status !== "succeeded") {
    const why = said.split("\n").map((l) => l.trim()).filter((l) => /error|denied|limit|quota|429|cancel/i.test(l)).pop() ?? said.split("\n").pop() ?? "";
    job.log("FIX", `Tirion stopped (${t.status}) after ${Math.round(t.durationMs / 1000)} s: ${why.slice(0, 220)}`);
  }
  const dirty = git(job, "status", "--porcelain").out.trim() !== "";
  if (!dirty && git(job, "rev-parse", "HEAD").out.trim() === headBefore) {
    job.log("FIX", `Tirion made no change for ${fp} (${t.status}); handing to you`);
    job.save({ status: "needs-you", reason: "Tirion made no change" });
    return false;
  }
  // Commit whatever Tirion left, with the task trailer, so a resumed run knows this step is done.
  git(job, "add", "-A", "--", ".", ":!.tirion", ":!.night-hire-task.lock");
  const what = describeChange(git(job, "diff", "--cached").out);
  git(job, "commit", "-q", "--allow-empty", "-m", `Night Hire: ${what}`, "-m", `Tirion session: ${t.sessionId}\nAttempt: ${attempt}\n\nNight-Hire-Task: ${fp}`);
  return true;
}

/** What a fix changed, in a few words, for its commit and the pull request's title. */
export function describeChange(diff: string): string {
  const parts: string[] = [];
  const files: string[] = [];
  let readme = "";
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const file = /^a\/(.+?) b\//.exec(section)?.[1] ?? "";
    files.push(file);
    const lines = (sign: string) => section.split("\n").filter((l) => l.startsWith(sign) && !l.startsWith(sign.repeat(3))).map((l) => l.slice(1).trim());
    if (/requirements[^/]*\.txt$/.test(file)) {
      const was = new Map(lines("-").map((l) => [nameOf(l), l]));
      for (const l of lines("+").filter((x) => /^[A-Za-z0-9]/.test(x))) parts.push(requirementChange(was.get(nameOf(l)), l));
    } else if (/^readme/i.test(file)) {
      const command = lines("+").find((l) => /^(sudo |apt|pip|npm|npx|python|uv|export |cp )/.test(l));
      readme = /^new file mode/m.test(section) ? "add a README with setup steps" : `README: ${command ? `add \`${command}\`` : "make the setup steps clearer"}`;
    }
  }
  if (parts.length === 0) parts.push(readme || `change ${files.join(", ") || "nothing"}`);
  return parts.filter(Boolean).slice(0, 4).join(", ").slice(0, 110);
}
const nameOf = (requirement: string) => requirement.split(/[\s[<>=!~;#]/)[0].toLowerCase();
function requirementChange(was: string | undefined, now: string): string {
  const spec = now.replace(/\s+#.*$/, "");
  if (!was) return `add ${spec}`;
  const pin = (s: string) => /==\s*([^\s;#,]+)/.exec(s)?.[1];
  return pin(was) && pin(spec) ? `raise ${nameOf(now)} from ${pin(was)} to ${pin(spec)}` : `change ${nameOf(now)} to \`${spec}\``;
}

interface Verdict {
  ok: boolean;
  /** One line per image, for the pull request. */
  proofs: string[];
  provenOn: string[];
  run?: RunResult;
  /** For Tirion's next try. */
  feedback?: string;
  progress?: boolean;
  /** Set when trying again is pointless. */
  stop?: string;
  /** The connection was the problem: leave the fix for a later check tonight. */
  later?: boolean;
}

const NO: Pick<Verdict, "ok" | "proofs" | "provenOn"> = { ok: false, proofs: [], provenOn: [] };

/** The cheat guard on the whole diff. Null when it is clean. */
function guard(job: Job): Verdict | null {
  const before = filesAt(job, job.baseSha);
  const after = filesAt(job, "HEAD");
  const g = checkFix({
    diff: git(job, "diff", `${job.baseSha}..HEAD`).out,
    readmeBefore: readmeAt(job, job.baseSha, before),
    readmeAfter: readmeAt(job, "HEAD", after),
    requirementsBefore: fileAt(job, job.baseSha, "requirements.txt"),
    requirementsAfter: fileAt(job, "HEAD", "requirements.txt"),
  });
  if (g.ok) return null;
  const why = g.violations.map((x) => `${x.rule} (${x.detail})`).join("; ").slice(0, 400);
  job.log("GUARD", `rejected ${job.fp}: ${why}`);
  // A fix that cheats ends here. A careless one gets another try.
  if (g.violations.some((v) => !v.soft)) return { ...NO, stop: "cheat guard" };
  return { ...NO, feedback: `The crew's guard refused your change: ${why}. Correct exactly that in the files, and keep the rest of your change.` };
}

/** Tirion's feedback after a failed new hire: keep what helped, fix what stopped them now. */
async function feedbackFor(job: Job, plan: Plan, run: RunResult, d: Diagnosis, opening: string): Promise<string> {
  const command = plan.steps.find((s) => s.n === run.lastStep)?.command;
  const output = `${run.errors ?? ""}\n${run.stdoutTail}\n${run.stderrTail}`;
  const facts = await lookUp(job, plan, d.cause, output);
  return [
    opening,
    `They stopped at setup step ${run.lastStep}${command ? `, \`${command}\`` : ""}. Diagnosis: ${d.cause}. ${d.summary}`,
    ADVICE[d.cause] ?? "",
    facts.length ? `Facts, checked just now: ${facts.join("; ")}. Use them.` : "",
    run.errors ? `The errors in their output, most frequent first:\n${run.errors}` : "",
    `The end of their output:\n${run.stdoutTail.slice(-900)}\n${run.stderrTail.slice(-900)}`,
    `Your change so far, already in the files:\n${git(job, "diff", `${job.baseSha}..HEAD`).out.slice(0, 1800)}`,
  ].filter(Boolean).join("\n\n");
}

/**
 * The proof: the cheat guard, then brand-new new hires on the fixed branch, first on the image that failed, then on the
 * other versions, so a fix can't break a version that worked. A version that already stopped at the same point without
 * the fix is reported, not held against it.
 */
async function prove(job: Job, attempt: number, reached: { left: number; seen: Set<string> }): Promise<Verdict> {
  const caught = guard(job);
  if (caught) return caught;

  // A verification is only as good as the commands it runs: fewer commands than before, or none, is refused. Found on
  // 22 Dec, when a "verification" passed in 1 s with nothing to run.
  const hidden = stepCheck(planAt(job, job.baseSha).plan.steps.length, planAt(job, "HEAD").plan.steps.length);
  if (hidden) {
    job.log("VERIFY", `rejected ${job.fp}: ${hidden}`);
    return { ...NO, feedback: `The crew could not check your change: ${hidden} Keep every setup command where a newcomer can copy it: in a fenced bash block, one command per line. The new hire has ${machine(job.r.image)}.` };
  }

  const proofs: string[] = [];
  const provenOn: string[] = [];
  let first: RunResult | undefined;
  for (const image of [job.r.image, ...pickImages(langOf(job.r.image)).filter((i) => i !== job.r.image)]) {
    const { run, plan } = await newHire(job, "HEAD", image, String(attempt));
    job.log("VERIFY", `second new hire on ${shortName(image)}: ${attemptWords(run)} in ${seconds(run)}`);
    if (outcome(run).ok) {
      first ??= run;
      provenOn.push(image);
      proofs.push(`- \`${shortName(image)}\`: ${attemptWords(run)}, in ${seconds(run)}`);
      continue;
    }
    const d = explainRun(job.r.repo, run);
    if (d.cause === "network") return { ...NO, later: true };
    const left = stepsLeft(plan, run.lastStep);
    if (image !== job.r.image) {
      const old = await withoutFix(job, image);
      if (!old.ok && left <= old.left) {
        job.log("VERIFY", `${shortName(image)} also stops there without the fix, so the fix isn't to blame: ${d.summary}`);
        proofs.push(`- \`${shortName(image)}\`: still stops at step ${run.lastStep}, as it does without this change. ${d.summary}`);
        continue;
      }
      return { ...NO, feedback: await feedbackFor(job, plan, run, d, `Your change fixed ${shortName(job.r.image)} but broke ${shortName(image)}, which got further before. Find a change that works on both.`) };
    }
    // Further than before, or the same step with a new error: the change helped, so keep it and fix the next problem.
    const problem = `${d.cause}|${d.summary}`;
    const progress = left < reached.left || (left === reached.left && !reached.seen.has(problem));
    reached.left = Math.min(left, reached.left);
    reached.seen.add(problem);
    if (progress && d.fixKind === "needs-you" && d.confident) {
      job.log("FIX", `the fix for ${job.fp} works, but the next problem needs you: ${d.summary}`);
      return { ...NO, stop: "the next problem needs a person" };
    }
    const opening = progress
      ? "Your change worked for the first problem: keep it. Another brand-new new hire got past it and hit the next problem. Fix that one too."
      : "Another brand-new new hire tried your change and it did not help. Try a different fix.";
    return { ...NO, progress, feedback: await feedbackFor(job, plan, run, d, opening) };
  }
  return { ok: true, proofs, provenOn, run: first };
}

/** Why the crew takes this failure on, or a line saying why it doesn't. */
function claim(r: CheckResult, nightId: string, log: Job["log"]): { fp: string; record: any } | null {
  const own: any = loadJson(fixRecordPath(r.fingerprint!), null);
  const record = own ?? openFixFor(r.repo, r.image);
  const fp: string = record?.fingerprint ?? r.fingerprint;
  if (record?.pr && (record.check ?? 1) >= CHECK) {
    log("SKIP", `fix ${fp} already open as PR #${record.pr.number}`);
    // The same pull request fixes this version too: say so in the report instead of asking for a second one.
    if (!own) saveJson(fixRecordPath(r.fingerprint!), { ...record, fingerprint: r.fingerprint, sameAs: fp });
    return null;
  }
  if (!record?.pr && (record?.status === "needs-you" || record?.status === "dry-run-verified")) {
    log("SKIP", `fix ${fp} already ${record.status === "needs-you" ? "handed to you" : "verified in a dry run"}`);
    return null;
  }
  const attempts: Record<string, number> = loadJson(attemptsPath(nightId), {});
  if ((attempts[r.repo] ?? 0) >= FIXES_PER_REPO) return null;
  saveJson(attemptsPath(nightId), { ...attempts, [r.repo]: (attempts[r.repo] ?? 0) + 1 });
  return { fp, record };
}

export async function tryFix(
  r: CheckResult,
  ctx: { nightId: string; event: EventFn; owner: string },
  ops: FixOps = defaultOps,
): Promise<void> {
  if (!r.fingerprint || !r.confident || !["doc", "code"].includes(String(r.fixKind))) return;
  const log: Job["log"] = (kind, msg, data) => ctx.event(kind, r.repo, null, msg, data);
  const claimed = claim(r, ctx.nightId, log);
  if (!claimed) return;
  const { fp, record } = claimed;
  const branch = record?.branch ?? `night-hire/${r.repo}/${fp}`;
  const base = path.join(workDir, "fixes", fp);
  const dir = path.join(base, "repo");
  fs.mkdirSync(base, { recursive: true });

  // 1. Fresh clone; reuse the branch if a killed run already pushed it.
  fs.rmSync(dir, { recursive: true, force: true });
  if (ops.sh(GIT, ["clone", "-q", `https://github.com/${ctx.owner}/${r.repo}`, dir]).code !== 0) {
    log("ERROR", `fix ${fp}: clone failed`);
    return;
  }
  const inDir = (...args: string[]) => ops.sh(GIT, args, dir).out.trim();
  const job: Job = {
    r, nightId: ctx.nightId, owner: ctx.owner, ops, log, fp, branch, base, dir, record,
    defaultBranch: inDir("symbolic-ref", "--short", "HEAD") || "main",
    baseSha: inDir("rev-parse", "HEAD"),
    save: (patch) => saveJson(fixRecordPath(fp), { ...(loadJson(fixRecordPath(fp), {}) as object), fingerprint: fp, repo: r.repo, branch, cause: r.cause, ...patch }),
  };
  const pushed = inDir("ls-remote", "--heads", "origin", branch) !== "";
  git(job, ...(pushed ? ["checkout", "-q", "-b", branch, `origin/${branch}`] : ["checkout", "-q", "-b", branch]));
  if (record?.pr) log("VERIFY", `PR #${record.pr.number} was proven with an older, weaker check: brand-new new hires try it again`);

  // 2-4. Tirion makes the change; the cheat guard checks it; brand-new new hires must pass with it. If they don't,
  // Tirion hears what they hit and tries again. A resumed run that finds the task commit already on the pushed branch
  // skips straight to the checks.
  const verdict = await fixUntilProven(job);
  if (!verdict) return;

  if (process.env.NIGHT_HIRE_DRY_RUN === "1") {
    log("FIX", `dry run: fix ${fp} passed the cheat guard and a fresh new hire; not pushing, no PR`);
    job.save({ status: "dry-run-verified", check: CHECK, provenOn: verdict.provenOn, verifyMs: verdict.run?.durationMs, title: titleOf(job), proofs: verdict.proofs });
    return;
  }
  const pr = openPullRequest(job, verdict);
  if (pr) await readGate(job, pr);
}

async function fixUntilProven(job: Job): Promise<Verdict | null> {
  const { r, fp } = job;
  const attemptOut = (loadJson(checkpointPath(r.runId), null) as any)?.state?.nodes?.attempt?.content ?? {};
  const said = (key: string) => String(attemptOut[key] ?? "");
  const output = `${said("errors")}\n${said("stdoutTail")}\n${said("stderrTail")}`;
  const errTail = `${said("errors") ? `The errors, most frequent first:\n${said("errors")}\n\nThe last lines:\n` : ""}${said("stdoutTail").slice(-1000)}\n${said("stderrTail").slice(-1200)}`.trim();
  const reached = {
    left: stepsLeft(planAt(job, job.baseSha).plan, Number(r.failedStep ?? 0)),
    seen: new Set([`${r.cause}|${r.summary}`]),
  };
  let feedback = "";
  let stuck = 0;
  let attempt = 1;
  for (; attempt <= MAX_ATTEMPTS && stuck < 2; attempt++) {
    const alreadyDone = attempt === 1 && git(job, "log", "-1", "--format=%B").out.includes(`Night-Hire-Task: ${fp}`);
    if (!alreadyDone) {
      const facts = attempt === 1 ? await lookUp(job, planAt(job, "HEAD").plan, String(r.cause), output) : [];
      if (!(await edit(job, attempt, fixTask(job.owner, r, attempt === 1 ? errTail : "", feedback, facts)))) return giveUp(job, null);
    }
    const verdict = await prove(job, attempt, reached);
    if (verdict.ok) return verdict;
    if (verdict.later) {
      job.log("VERIFY", `the network is too slow to check fix ${fp} now; it is tried again with this repo's next check`);
      return null;
    }
    if (verdict.stop) return giveUp(job, verdict.stop);
    if (!verdict.progress) stuck++;
    feedback = verdict.feedback ?? "";
  }
  return giveUp(job, `none of the ${attempt - 1} tries got a fresh new hire all the way through`);
}

/** Hands the failure to a person. An open pull request that no longer holds up gets a comment saying so. */
function giveUp(job: Job, reason: string | null): null {
  if (reason) {
    job.log("FIX", `${job.fp} goes to you: ${reason}`);
    job.save({ status: "needs-you", reason });
  }
  if (job.record?.pr && process.env.NIGHT_HIRE_DRY_RUN !== "1") {
    job.save({ check: CHECK });
    const why = "Night Hire checked this pull request again with a stricter new hire (the app has to answer on a port, with a real PostgreSQL when the README asks for one) and it did not get all the way through. It is not ready: please don't merge it yet.";
    job.ops.sh(GH, ["pr", "comment", String(job.record.pr.number), "--repo", `${job.owner}/${job.r.repo}`, "--body", why], job.dir);
  }
  return null;
}

const titleOf = (job: Job) => `Night Hire: ${describeChange(git(job, "diff", `${job.baseSha}..HEAD`).out)}`.slice(0, 120);

function prBody(job: Job, verdict: Verdict): string {
  const { r } = job;
  const step = planAt(job, job.baseSha).plan.steps.find((s) => String(s.n) === String(r.failedStep));
  const stopped = r.cause === "no-setup-steps" ? "there was nothing to follow" : `setup stopped at step ${r.failedStep ?? "?"}${step ? ` (\`${step.command}\`)` : ""}`;
  const session = (loadJson(fixRecordPath(job.fp), {}) as any).sessionId ?? "";
  return [
    `**What a new hire hit:** following the README in a clean \`${shortName(r.image)}\` container, ${stopped}. ${r.summary ?? r.cause}`,
    "",
    `**What changed** (by the Tirion coding agent, session \`${session}\`):`,
    "",
    "```",
    git(job, "diff", "--stat", `${job.baseSha}..HEAD`).out.trim(),
    "```",
    "",
    "**How it was proven:** brand-new new hires followed the README on this branch, each in a fresh container:",
    "",
    ...verdict.proofs,
    "",
    "A cheat guard checked that no setup step was deleted, no failure was hidden, no package was stubbed and no test was touched.",
    "",
    "Opened by Night Hire during the WeMakeDevs Night Shift hackathon. It never merges: please review.",
  ].join("\n");
}

/** 5. Push and open (or reuse) the pull request. Never merge. */
function openPullRequest(job: Job, verdict: Verdict): { number: number; url: string } | null {
  const { ops, r, fp, branch, dir } = job;
  const repo = `${job.owner}/${r.repo}`;
  if (git(job, "push", "-q", "origin", branch).code !== 0) {
    job.log("ERROR", `fix ${fp}: push failed`);
    return null;
  }
  const title = titleOf(job);
  const body = prBody(job, verdict);
  const existing = ops.sh(GH, ["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number,url"], dir).out;
  let pr: { number: number; url: string } | undefined;
  try { pr = (JSON.parse(existing || "[]") as any[])[0]; } catch { pr = undefined; }
  const reused = !!pr;
  if (pr) {
    // The branch was proven again: the description must say what was proven this time, not before.
    ops.sh(GH, ["pr", "edit", String(pr.number), "--repo", repo, "--title", title, "--body", body], dir);
  } else {
    const created = ops.sh(GH, ["pr", "create", "--repo", repo, "--head", branch, "--base", job.defaultBranch, "--title", title, "--body", body], dir);
    const url = created.out.match(/https:\/\/github\.com\/\S+\/pull\/(\d+)/);
    if (!url) {
      job.log("ERROR", `fix ${fp}: could not open the PR: ${created.out.slice(-200)}`);
      return null;
    }
    pr = { number: Number(url[1]), url: url[0] };
  }
  job.save({ status: "pr-open", pr, title, check: CHECK, verifiedOn: r.image, provenOn: verdict.provenOn, verifyMs: verdict.run?.durationMs });
  const res: any = loadJson(resultPath(r.runId), null);
  if (res) saveJson(resultPath(r.runId), { ...res, pr, fixedBy: "tirion" });
  // This failure may have a new id (the reader changed): tie it to the pull request that fixes it.
  if (r.fingerprint !== fp) saveJson(fixRecordPath(r.fingerprint!), { ...(loadJson(fixRecordPath(fp), {}) as object), fingerprint: r.fingerprint, sameAs: fp });
  job.log("PR", `${reused ? "updated" : "opened"} ${pr.url} for ${fp}: ${title.replace("Night Hire: ", "")}${reused ? " (proven again; the description says how)" : ""}`, { pr });
  return pr;
}

/** 6. Read SonarQube's quality gate for the PR (docs-only changes may show NONE). */
async function readGate(job: Job, pr: { number: number }): Promise<void> {
  let status = "PENDING";
  for (let i = 0; i < 6 && (status === "PENDING" || status === "NONE"); i++) {
    await job.ops.sleep(60_000);
    status = await job.ops.gate(job.r.repo, pr.number);
    if (status === "NONE" && i >= 2) break;
  }
  job.log("GATE", `SonarQube gate on PR #${pr.number}: ${status}`);
  job.save({ gate: status });
  if (status === "ERROR") {
    job.ops.sh(GH, ["pr", "comment", String(pr.number), "--repo", `${job.owner}/${job.r.repo}`, "--body", "Night Hire: SonarQube's quality gate failed on this PR, so it is not ready. Leaving it for a person."], job.dir);
  }
}
