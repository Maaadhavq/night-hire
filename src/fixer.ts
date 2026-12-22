// Fix mode: after a failed check, Tirion fixes it on a branch, the cheat guard checks the diff, a second fresh new hire
// must succeed, then a pull request opens and SonarQube's gate is read. Never merges. Every step is safe to repeat.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT, GH } from "./bins.js";
import { workDir } from "./paths.js";
import { saveJson, loadJson } from "./state.js";
import { toShellScript } from "./readme.js";
import { runInContainer, pickImages, type RunOpts, type RunResult } from "./podman.js";
import { checkFix } from "./guard.js";
import { diagnose } from "./diagnose.js";
import { runTirionFix, type RunTirionFixOptions, type RunTirionFixResult } from "./worker.js";
import { resultPath, checkpointPath, type CheckResult } from "./runner.js";
import { planSteps, type EventFn } from "./tools.js";
import { findWheelFix, failingPackage, describeWheelFix, type WheelFix } from "./pypi.js";

export interface FixOps {
  sh: (cmd: string, args: string[], cwd?: string) => { code: number; out: string };
  tirion: (o: RunTirionFixOptions) => Promise<RunTirionFixResult>;
  run: (o: RunOpts) => Promise<RunResult>;
  gate: (repo: string, pr: number) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  /** PyPI lookup for "no ready-made build" failures (tests pass a fake). */
  wheelFix?: (pkg: string, requirements: string, py: string) => Promise<WheelFix | null>;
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

const README = ["README.md", "readme.md", "Readme.md", "README.rst", "README"];

/** What to tell Tirion for each kind of failure the Mentor names. */
const ADVICE: Record<string, string> = {
  "no-wheel-for-python":
    "A pinned package has no ready-made build (wheel) for this Python version, so pip tries to compile it and fails. " +
    "Raise that pin, and only the pins that must move with it, to the oldest release that supports this Python version " +
    "(look in requirements*.txt, pyproject.toml and setup.py). Then say in the README which Python versions work.",
  "module-not-found":
    "The code imports a module that the dependency files do not list. Add it to requirements.txt (or pyproject.toml) with a version that works.",
  "command-not-found":
    "The README uses a command a clean Linux machine does not have (it may be Windows-only, such as `py` or " +
    "`venv\\Scripts\\activate`). Add the Linux and macOS form next to it; keep the Windows one.",
  "missing-system-library":
    "Setup needs a system library a clean machine does not have. Add the command that installs it " +
    "(for Debian or Ubuntu, `apt-get install ...`) to the README, before the step that needs it.",
  "port-never-opened":
    "The app never started listening. Make the README's run command work for a fresh clone; document any setting it needs, with a safe local default.",
};

export function fixTask(owner: string, r: CheckResult, errTail: string, feedback: string, facts = ""): string {
  return [
    `Fix the repository ${owner}/${r.repo} so a newcomer can set it up by following its README on a clean Linux machine.`,
    `A brand-new new hire followed the README in a clean ${r.image.split("/").pop()} container and got stuck at setup step ${r.failedStep ?? "?"}.`,
    `Diagnosis: ${r.cause}. ${r.summary ?? ""}`,
    ADVICE[r.cause ?? ""] ?? "Make the README's setup steps work as written.",
    r.mentor ? `Mentor's note: ${r.mentor}` : "",
    facts ? `Fact from PyPI, checked just now: ${facts}. Use it.` : "",
    errTail ? `The end of the error output:\n${errTail}` : "",
    feedback ? `Your previous change was tried by another brand-new new hire and it still failed. Its output:\n${feedback}\nTry a different fix.` : "",
    "Rules: make the smallest change that fixes it, and change nothing the fix does not need (do not raise other pins). " +
      "If you write which Python versions work, name only 3.12, 3.13 and 3.14: those are the versions the new hire checks. " +
      "Never delete a documented step (add an alternative instead). Never add `|| true` or `--force`. " +
      "Never stub or remove a package. Never touch tests. You cannot run pip or reach the network here: decide from the error and the files. When you are done, stop.",
  ].filter(Boolean).join("\n\n");
}

/** Why a changed README can't be verified, or null: it must give a new hire at least one setup command, and no fewer than before. */
export function stepCheck(before: number, after: number): string | null {
  if (after === 0) return `the changed README gives a new hire no setup commands to run (it gave ${before} before).`;
  if (after < before) return `the changed README gives a new hire ${after} setup commands; it gave ${before} before.`;
  return null;
}

/** Models Tirion fixes with, in order (NIGHT_HIRE_FIX_MODELS overrides). */
export const fixModels = () =>
  (process.env.NIGHT_HIRE_FIX_MODELS ?? "gemini-3.5-flash-lite,gemini-3.1-flash-lite").split(",").map((m) => m.trim()).filter(Boolean);

/** True when a model stopped on its free DAILY quota (a per-minute limit just waits and isn't this). */
export function dailyQuotaUsedUp(text: string): boolean {
  const quota = /RESOURCE_EXHAUSTED|exceeded your current quota|quota exceeded/i.test(text);
  const daily = /PerDay|per.?day|retry in \d+\s*h|limit:\s*500\b/i.test(text);
  return quota && daily && !/PerMinute|per.?minute/i.test(text);
}
const quotaFile = (nightId: string) => path.join(workDir, "fixes", `quota-${nightId}.json`);
const modelUsedUp = (nightId: string, model: string) => ((loadJson(quotaFile(nightId), { usedUp: [] }) as any).usedUp as string[]).includes(model);
function markModelUsedUp(nightId: string, model: string) {
  const q = loadJson(quotaFile(nightId), { usedUp: [] }) as any;
  if (!q.usedUp.includes(model)) saveJson(quotaFile(nightId), { usedUp: [...q.usedUp, model] });
}

/** A failed fresh new hire whose output reads as a network problem (not the fix's fault). */
export function networkHiccup(repo: string, run: RunResult): boolean {
  return diagnose({ repo, step: String(run.lastStep), stdoutTail: run.stdoutTail, stderrTail: run.stderrTail, findings: [] }).cause === "network";
}

/** At most this many Tirion sessions per night, to stay inside the free model quota. */
export const tirionBudget = () => Number(process.env.NIGHT_HIRE_TIRION_BUDGET ?? 14);
function takeTirionSession(nightId: string): boolean {
  const file = path.join(workDir, "fixes", `tirion-budget-${nightId}.json`);
  const used = Number((loadJson(file, { used: 0 }) as any).used) || 0;
  if (used >= tirionBudget()) return false;
  saveJson(file, { used: used + 1 });
  return true;
}
const fixRecordPath = (fp: string) => path.join(workDir, "fixes", `${fp}.json`);

export async function tryFix(
  r: CheckResult,
  ctx: { nightId: string; event: EventFn; owner: string },
  ops: FixOps = defaultOps,
): Promise<void> {
  const { event, owner } = ctx;
  if (!r.fingerprint || !r.confident || !["doc", "code"].includes(String(r.fixKind))) return;
  const fp = r.fingerprint;
  const branch = `night-hire/${r.repo}/${fp}`;

  // One PR per failure, ever; at most 2 fix attempts per repo per night.
  const record: any = loadJson(fixRecordPath(fp), null);
  if (record?.pr || record?.status === "needs-you" || record?.status === "dry-run-verified") {
    event("SKIP", r.repo, null, `fix ${fp} already ${record.pr ? `open as PR #${record.pr.number}` : record.status === "needs-you" ? "handed to you" : "verified in a dry run"}`);
    return;
  }
  const attemptsFile = path.join(workDir, "fixes", `attempts-${ctx.nightId}.json`);
  const attempts: Record<string, number> = loadJson(attemptsFile, {});
  if ((attempts[r.repo] ?? 0) >= 2) return;
  attempts[r.repo] = (attempts[r.repo] ?? 0) + 1;
  saveJson(attemptsFile, attempts);

  const save = (patch: object) => saveJson(fixRecordPath(fp), { ...(loadJson(fixRecordPath(fp), {}) as object), fingerprint: fp, repo: r.repo, branch, ...patch });
  const base = path.join(workDir, "fixes", fp);
  const dir = path.join(base, "repo");
  fs.mkdirSync(base, { recursive: true });

  // 1. Fresh clone; reuse the branch if a killed run already pushed it.
  fs.rmSync(dir, { recursive: true, force: true });
  if (ops.sh(GIT, ["clone", "-q", `https://github.com/${owner}/${r.repo}`, dir]).code !== 0) {
    event("ERROR", r.repo, null, `fix ${fp}: clone failed`);
    return;
  }
  const defaultBranch = ops.sh(GIT, ["symbolic-ref", "--short", "HEAD"], dir).out.trim() || "main";
  const baseSha = ops.sh(GIT, ["rev-parse", "HEAD"], dir).out.trim();
  const remoteHas = ops.sh(GIT, ["ls-remote", "--heads", "origin", branch], dir).out.trim() !== "";
  ops.sh(GIT, remoteHas ? ["checkout", "-q", "-b", branch, `origin/${branch}`] : ["checkout", "-q", "-b", branch], dir);
  if (remoteHas) ops.sh(GIT, ["fetch", "-q", "origin", branch], dir);

  // 2-4. Tirion makes the change; the cheat guard checks it; a second, brand-new new hire must pass with it.
  // If that new hire still fails, Tirion gets one more try with the new error. A resumed run that finds the task
  // commit already on the pushed branch skips straight to the checks.
  const hasTaskCommit = () => ops.sh(GIT, ["log", "-1", "--format=%B"], dir).out.includes(`Night-Hire-Task: ${fp}`);
  const show = (rev: string, file: string) => ops.sh(GIT, ["show", `${rev}:${file}`], dir);
  const before = (f: string) => { const s = show(baseSha, f); return s.code === 0 ? s.out : ""; };
  const after = (f: string) => { const s = show("HEAD", f); return s.code === 0 ? s.out : ""; };
  const attemptOut = (loadJson(checkpointPath(r.runId), null) as any)?.state?.nodes?.attempt?.content ?? {};
  const errTail = `${String(attemptOut.stdoutTail ?? "").slice(-800)}\n${String(attemptOut.stderrTail ?? "").slice(-1200)}`.trim();
  let sessionId = record?.sessionId ?? "";
  let feedback = "";
  let v: RunResult | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (attempt > 1 || !hasTaskCommit()) {
      if (!takeTirionSession(ctx.nightId)) {
        event("FIX", r.repo, null, `Tirion's budget for tonight (${tirionBudget()} sessions) is used up; ${fp} goes to the morning report`);
        save({ status: "needs-you", reason: "Tirion budget for the night used up" });
        return;
      }
      event("FIX", r.repo, null, attempt === 1 ? `Tirion is fixing ${fp}: ${r.summary ?? r.cause}` : `Tirion's first fix for ${fp} did not pass the second new hire; second try with the new error`);
      // Tirion has no network: for "no ready-made build" failures the crew asks PyPI which release would install.
      let facts = "";
      const py = /python:(\d+\.\d+)/.exec(r.image)?.[1];
      const pkg = py ? failingPackage(attempt === 1 ? errTail : feedback) : null;
      const reqFile = path.join(dir, "requirements.txt");
      if (py && pkg && fs.existsSync(reqFile)) {
        const wf = await (ops.wheelFix ?? findWheelFix)(pkg, fs.readFileSync(reqFile, "utf8"), py);
        if (wf) {
          facts = describeWheelFix(wf, py);
          event("FIX", r.repo, null, `PyPI: ${facts}`);
        }
      }
      const headBefore = ops.sh(GIT, ["rev-parse", "HEAD"], dir).out.trim();
      // Tirion's model: the first whose free daily quota isn't used up tonight. If a session stops on the daily quota,
      // that model is marked used up for the night and the same attempt continues on the next one.
      let t: RunTirionFixResult | undefined;
      for (const model of fixModels()) {
        if (modelUsedUp(ctx.nightId, model)) continue;
        t = await ops.tirion({ worktreeDir: dir, task: fixTask(owner, r, errTail, feedback, facts), timeoutSec: 1200, model });
        if (t.status !== "succeeded" && dailyQuotaUsedUp(t.stdoutTail)) {
          markModelUsedUp(ctx.nightId, model);
          event("FIX", r.repo, null, `${model}'s free quota for today is used up; Tirion continues on the next model`);
          continue;
        }
        break;
      }
      if (!t) {
        event("FIX", r.repo, null, `every model's free quota for today is used up; ${fp} waits for the 1:30 PM IST reset`);
        save({ status: "needs-you", reason: "model quota used up" });
        return;
      }
      sessionId = t.sessionId;
      const said = t.stdoutTail.replace(/(AQ\.|AIza|github_pat_|ghp_)[\w.-]+/g, "[key]");
      save({ sessionId, tirionStatus: t.status, attempt, tirionTail: said.slice(-800) });
      if (t.status !== "succeeded") {
        const why = said.split("\n").map((l) => l.trim()).filter((l) => /error|denied|limit|quota|429|cancel/i.test(l)).pop() ?? said.split("\n").pop() ?? "";
        event("FIX", r.repo, null, `Tirion stopped (${t.status}) after ${Math.round(t.durationMs / 1000)} s: ${why.slice(0, 220)}`);
      }
      const dirty = ops.sh(GIT, ["status", "--porcelain"], dir).out.trim() !== "";
      if (!dirty && ops.sh(GIT, ["rev-parse", "HEAD"], dir).out.trim() === headBefore) {
        event("FIX", r.repo, null, `Tirion made no change for ${fp} (${t.status}); handing to you`);
        save({ status: "needs-you", reason: "Tirion made no change" });
        return;
      }
      // Commit whatever Tirion left, with the task trailer, so a resumed run knows this step is done.
      ops.sh(GIT, ["add", "-A", "--", ".", ":!.tirion", ":!.night-hire-task.lock"], dir);
      ops.sh(GIT, ["commit", "-q", "--allow-empty", "-m", `Night Hire: ${r.summary ?? r.cause}`, "-m", `Tirion session: ${sessionId}\nAttempt: ${attempt}\n\nNight-Hire-Task: ${fp}`], dir);
    }

    // Cheat guard on the whole diff against the default branch. A fix that cheats is never retried.
    const readmeName = README.find((n) => fs.existsSync(path.join(dir, n))) ?? "README.md";
    const guard = checkFix({
      diff: ops.sh(GIT, ["diff", `${baseSha}..HEAD`], dir).out,
      readmeBefore: before(readmeName),
      readmeAfter: after(readmeName),
      requirementsBefore: before("requirements.txt"),
      requirementsAfter: after("requirements.txt"),
    });
    if (!guard.ok) {
      event("GUARD", r.repo, null, `rejected ${fp}: ${guard.violations.map((x) => `${x.rule} (${x.detail})`).join("; ").slice(0, 300)}`);
      save({ status: "needs-you", reason: "cheat guard", violations: guard.violations });
      return;
    }

    // A second, brand-new new hire on the fixed branch: first on the image that failed, then on the other versions of
    // the same language, so a fix can't break a version that worked. Each run gets a fresh copy of the branch (the
    // container must leave nothing in the commit).
    // The second new hire plans exactly as the first did (README commands, or the obvious install when there are
    // none). And a verification is only as good as the commands it runs: fewer commands than before, or none, is
    // refused. Found on 22 Dec, when a "verification" passed in 1 s with nothing to run.
    const filesAt = (rev: string) => ops.sh(GIT, ["ls-tree", "--name-only", rev], dir).out.split("\n").map((x) => x.trim()).filter(Boolean);
    const { steps } = planSteps(after(readmeName), filesAt("HEAD"));
    const hidden = stepCheck(planSteps(before(readmeName), filesAt(baseSha)).steps.length, steps.length);
    if (hidden) {
      event("VERIFY", r.repo, null, `rejected ${fp}: ${hidden}`);
      feedback = `${hidden} Keep every setup command where a newcomer can copy it: in a fenced bash block, or as inline code that holds only the command.`;
      if (attempt === 2) {
        save({ status: "needs-you", reason: "the fixed README hides its setup commands" });
        return;
      }
      continue;
    }
    const script = toShellScript(steps);
    const lang = r.image.includes("node:") ? "node" : "python";
    const images = [r.image, ...pickImages(lang).filter((i) => i !== r.image)];
    let verified = true;
    let brokeOn = "";
    let lastRun: RunResult | undefined;
    for (const image of images) {
      const verifyDir = path.join(base, "verify");
      fs.rmSync(verifyDir, { recursive: true, force: true });
      fs.cpSync(dir, verifyDir, { recursive: true });
      fs.rmSync(path.join(verifyDir, ".git"), { recursive: true, force: true });
      const tag = image.split(":").pop()!.replace("-slim", "");
      let run = await ops.run({ image, runId: `verify-${fp}-${attempt}-${tag}`, repoDir: verifyDir, script, timeoutSec: 1200 });
      let ok = run.exitCode === 0 && !run.timedOut;
      if (!ok && networkHiccup(r.repo, run)) {
        // Not the fix's fault: the connection dropped or crawled. One more fresh new hire after a minute.
        event("VERIFY", r.repo, null, `second new hire on ${image.split("/").pop()} hit a network hiccup; trying once more in a minute`);
        await ops.sleep(60_000);
        fs.rmSync(verifyDir, { recursive: true, force: true });
        fs.cpSync(dir, verifyDir, { recursive: true });
        fs.rmSync(path.join(verifyDir, ".git"), { recursive: true, force: true });
        run = await ops.run({ image, runId: `verify-${fp}-${attempt}-${tag}-retry`, repoDir: verifyDir, script, timeoutSec: 1200 });
        ok = run.exitCode === 0 && !run.timedOut;
      }
      event("VERIFY", r.repo, null, `second new hire on ${image.split("/").pop()}: ${ok ? "passed" : `still failing at step ${run.lastStep}`} in ${Math.round(run.durationMs / 1000)} s`);
      if (image === r.image) v = run;
      lastRun = run;
      if (!ok) {
        verified = false;
        brokeOn = image === r.image ? "" : image.split("/").pop()!;
        break;
      }
    }
    if (verified) break;
    const failedRun = lastRun ?? v!;
    feedback = `${brokeOn ? `It fixed ${r.image.split("/").pop()} but broke ${brokeOn}, which worked before. ` : ""}${failedRun.stdoutTail.slice(-400)}\n${failedRun.stderrTail.slice(-1100)}`;
    if (attempt === 2) {
      save({ status: "needs-you", reason: "neither fix passed a fresh new hire", verifyTail: failedRun.stderrTail.slice(-500) });
      return;
    }
  }
  if (!v) return;

  if (process.env.NIGHT_HIRE_DRY_RUN === "1") {
    event("FIX", r.repo, null, `dry run: fix ${fp} passed the cheat guard and a fresh new hire; not pushing, no PR`);
    save({ status: "dry-run-verified", sessionId, verifyMs: v.durationMs });
    return;
  }

  // 5. Push and open (or reuse) the pull request. Never merge.
  if (ops.sh(GIT, ["push", "-q", "origin", branch], dir).code !== 0) {
    event("ERROR", r.repo, null, `fix ${fp}: push failed`);
    return;
  }
  const existing = ops.sh(GH, ["pr", "list", "--repo", `${owner}/${r.repo}`, "--head", branch, "--state", "open", "--json", "number,url"], dir).out;
  let pr: { number: number; url: string } | undefined;
  try { pr = (JSON.parse(existing || "[]") as any[])[0]; } catch { pr = undefined; }
  // Title: Tirion's own commit subject says what changed; else what the fix is for.
  const subjects = ops.sh(GIT, ["log", "--format=%s", `${baseSha}..HEAD`], dir).out.split("\n").map((x) => x.trim()).filter((x) => x && !x.startsWith("Night Hire:"));
  const title = `Night Hire: ${subjects[0] ?? `make the README setup work on ${r.image.split("/").pop()}`}`.slice(0, 120);
  const body = [
      `**What a new hire hit:** following the README in a clean \`${r.image.split("/").pop()}\` container, setup stopped at step ${r.failedStep ?? "?"}: ${String(r.summary ?? r.cause).replace(/\.+$/, "")}.`,
      "",
      `**What changed:** the smallest fix the Tirion coding agent found (Tirion session \`${sessionId}\`):`,
      "",
      "```",
      ops.sh(GIT, ["diff", "--stat", `${baseSha}..HEAD`], dir).out.trim(),
      "```",
      "",
      `**How it was proven:** a second, brand-new new hire followed the fixed README in a fresh \`${r.image.split("/").pop()}\` container and finished in ${Math.round(v.durationMs / 1000)} s, and fresh new hires on the other versions (${pickImages(r.image.includes("node:") ? "node" : "python").filter((i) => i !== r.image).map((i) => i.split("/").pop()).join(", ") || "none"}) still pass. A cheat guard checked that no setup step was deleted, no failure was hidden and no package was stubbed.`,
      "",
      "Opened by Night Hire during the WeMakeDevs Night Shift hackathon. It never merges: please review.",
    ].join("\n");
  let reused = false;
  if (pr) {
    // The branch got new, verified commits: the description must say what was proven this time, not before.
    reused = true;
    ops.sh(GH, ["pr", "edit", String(pr.number), "--repo", `${owner}/${r.repo}`, "--title", title, "--body", body], dir);
  } else {
    const created = ops.sh(GH, ["pr", "create", "--repo", `${owner}/${r.repo}`, "--head", branch, "--base", defaultBranch, "--title", title, "--body", body], dir);
    const url = created.out.match(/https:\/\/github\.com\/\S+\/pull\/(\d+)/);
    if (!url) {
      event("ERROR", r.repo, null, `fix ${fp}: could not open the PR: ${created.out.slice(-200)}`);
      return;
    }
    pr = { number: Number(url[1]), url: url[0] };
  }
  save({ status: "pr-open", pr, title, sessionId, verifiedOn: r.image, verifyMs: v.durationMs });
  const res: any = loadJson(resultPath(r.runId), null);
  if (res) saveJson(resultPath(r.runId), { ...res, pr, fixedBy: "tirion" });
  event("PR", r.repo, null, `${reused ? "updated" : "opened"} ${pr.url} for ${fp}${reused ? " with newly verified commits and a description of what was proven" : ""}`, { pr, sessionId });

  // 6. Read SonarQube's quality gate for the PR (docs-only changes may show NONE).
  let status = "PENDING";
  for (let i = 0; i < 6 && (status === "PENDING" || status === "NONE"); i++) {
    await ops.sleep(60_000);
    status = await ops.gate(r.repo, pr.number);
    if (status === "NONE" && i >= 2) break;
  }
  event("GATE", r.repo, null, `SonarQube gate on PR #${pr.number}: ${status}`);
  save({ gate: status });
  if (status === "ERROR") {
    ops.sh(GH, ["pr", "comment", String(pr.number), "--repo", `${owner}/${r.repo}`, "--body", "Night Hire: SonarQube's quality gate failed on this PR, so it is not ready. Leaving it for a person."], dir);
  }
}
