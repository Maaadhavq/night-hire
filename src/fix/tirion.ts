// The Fixer's step: running headless Tirion sessions, gathering facts, and committing changes.
import { type Job, type Answer, Pause } from "./types.js";
import { git, headSha, lastTurn, filesAt, fileAt, planAt, wholeDiff } from "./job.js";
import { saveRecord, loadRecord, countFix } from "./records.js";
import { canDesign, fixModels, dailyQuotaUsedUp, perMinuteWait, overloaded, rest, isResting, tirionBudget, takeSession } from "./models.js";
import { fixTask, ticketTask, pythonOf } from "./task.js";
import { describeChange } from "./change.js";
import { factsFor } from "../facts.js";
import { checkpointPath } from "../runner.js";
import { loadJson } from "../state.js";

const CONTINUE = "The limit has passed. Go on where you stopped, finish the change, then stop.";
const NUDGE = "Nobody is awake to give that permission. You cannot run commands or reach the network here. Make the change by editing the files, then stop.";

export async function lookUp(job: Job, plan: any, cause: string, output: string): Promise<string[]> {
  const files = Object.fromEntries(
    filesAt(job, "HEAD")
      .filter((f) => /^requirements[\w.-]*\.txt$/.test(f))
      .map((f) => [f, fileAt(job, "HEAD", f)])
  );
  const installed = plan.steps.flatMap((s: any) => [...s.command.matchAll(/(?:-r|--requirement)[\s=]+(?:\.\/)?(\S+)/g)].map((m) => m[1]));
  const facts = await factsFor(
    { cause, output, requirements: files["requirements.txt"] ?? "", py: pythonOf(job.state.failure.image), files, installed },
    job.ops
  );
  if (facts.length > 0) {
    job.log("FIX", `looked up for Tirion: ${facts.join("; ")}`);
  }
  return facts;
}

function isTirionTurnDone(job: Job): boolean {
  const turn = lastTurn(job);
  const sha = headSha(job);
  const sentBack = job.state.redos.some((r) => r.sha === sha);
  return turn > 0 && !sentBack;
}

function latestRedo(job: Job) {
  return job.state.redos.slice(-1)[0];
}

async function buildTaskText(job: Job, prevTurn: number): Promise<string> {
  const lastRedo = latestRedo(job);
  const feedback = lastRedo?.feedback ?? "";
  if (job.state.ticket) {
    return ticketTask(job.state.owner, job.state.failure.repo, job.state.ticket, feedback);
  }
  if (prevTurn === 0) {
    const cp = loadJson(checkpointPath(job.state.failure.runId), null);
    const content = cp?.state?.nodes?.attempt?.content ?? {};
    const errors = content.errors || "";
    const stdoutTail = content.stdoutTail || "";
    const stderrTail = content.stderrTail || "";
    const errParts: string[] = [];
    if (errors) {
      errParts.push(`The errors, most frequent first:\n${errors}`);
    }
    errParts.push("The last lines:");
    if (stdoutTail) {
      errParts.push(stdoutTail.slice(-1000));
    }
    if (stderrTail) {
      errParts.push(stderrTail.slice(-1200));
    }
    const errTail = errParts.join("\n\n");
    const plan = planAt(job, "HEAD").plan;
    const facts = await lookUp(job, plan, job.state.failure.cause ?? "", `${errors}\n${stdoutTail}\n${stderrTail}`);
    return fixTask(job.state.owner, job.state.failure, errTail, feedback, facts);
  }
  return fixTask(job.state.owner, job.state.failure, "", feedback, []);
}

async function runSession(job: Job, model: string, task: string) {
  const ask = (text: string, resume?: string) =>
    job.ops.tirion({ worktreeDir: job.dir, task: text, timeoutSec: 1200, model, ...(resume ? { resume } : {}) });
  let t = await ask(task);
  let waits = 0;
  let nudges = 0;
  while (t.status !== "succeeded" && t.sessionId.startsWith("sess_")) {
    const wait = perMinuteWait(t.stdoutTail);
    // A whole new minute and not one step: the request is bigger than the limit, and waiting does not change that
    const stuck = waits > 0 && t.stdoutTail.includes("no tool calls");
    if (wait !== null && waits < 8 && !stuck) {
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
  return t;
}

async function tryModels(job: Job, task: string) {
  const nightId = job.state.nightId;
  for (const model of fixModels().filter((m) => !job.state.ticket || canDesign(m))) {
    if (isResting(nightId, model)) {
      continue;
    }
    const t = await runSession(job, model, task);
    if (t.status !== "succeeded" && dailyQuotaUsedUp(t.stdoutTail)) {
      rest(nightId, model, 120);
      job.log("FIX", `${model}'s free quota for today is used up; Tirion continues on the next model`);
    } else if (t.status !== "succeeded" && overloaded(t.stdoutTail)) {
      rest(nightId, model, 30);
      job.log("FIX", `${model} is overloaded right now; Tirion continues on the next model`);
    } else if (t.status !== "succeeded" && perMinuteWait(t.stdoutTail) !== null) {
      rest(nightId, model, 30);
      job.log("FIX", `${model} stays at its per-minute limit; Tirion continues on the next model`);
    } else {
      return t;
    }
  }
  return null;
}

function waitTheFix(job: Job): never {
  const fp = job.state.fp;
  job.log("FIX", `no free model can take ${fp} right now; it is tried again with this repo's next check`);
  saveRecord(job, { status: "waiting", reason: "no free model quota at the time" });
  countFix(job.state.nightId, job.state.failure.repo, -1);
  throw new Pause("no free model quota at the time");
}

const withoutKeys = (s: string) => s.replace(/(AQ\.|AIza|github_pat_|ghp_)[\w.-]+/g, "[key]");

function saveTirionRecord(job: Job, result: any, turn: number) {
  const sanitizedTail = withoutKeys(result.stdoutTail || "");
  const tirionTail = sanitizedTail.slice(-800);
  saveRecord(job, {
    sessionId: result.sessionId,
    tirionStatus: result.status,
    attempt: turn,
    tirionTail,
  });
  if (result.status !== "succeeded") {
    const lines = sanitizedTail.split("\n").map((l: string) => l.trim()).filter(Boolean);
    const whyLine =
      lines.slice().reverse().find((l: string) => /error|denied|limit|quota|429|cancel/i.test(l)) ||
      lines[lines.length - 1] ||
      result.status;
    const why = whyLine.slice(0, 220);
    job.log("FIX", `Tirion stopped (${result.status}) after ${Math.round((result.durationMs ?? 0) / 1000)} s: ${why}`);
  }
}

function commitChange(job: Job, turn: number) {
  const fp = job.state.fp;
  git(job, "add", "-A", "--", ".", ":!.tirion", ":!.night-hire-task.lock");
  const diff = git(job, "diff", "--cached").out;
  const description = describeChange(diff);
  const subject = `Night Hire: ${description}`;
  const body = `Tirion session: ${loadRecord(fp).sessionId}\nAttempt: ${turn}\n\nNight-Hire-Task: ${fp}`;
  git(job, "commit", "-q", "--allow-empty", "-m", subject, "-m", body);
}

function logStart(job: Job, turn: number) {
  const fp = job.state.fp;
  const lastRedo = latestRedo(job);
  if (turn === 1) {
    if (job.state.ticket) {
      job.log("FIX", `Tirion is fixing ${fp} (a first ticket): ${job.state.ticket.message}`);
    } else {
      const summary = job.state.failure.summary ?? job.state.failure.cause;
      job.log("FIX", `Tirion is fixing ${fp}: ${summary}`);
    }
  } else {
    const by = lastRedo?.by;
    if (by === "new hires") {
      job.log("FIX", `Tirion gets another try at ${fp}, with what the last new hire hit`);
    } else if (by === "guard") {
      job.log("FIX", `Tirion gets another try at ${fp}, with what the guard refused`);
    } else if (by === "sonarqube") {
      job.log("FIX", `Tirion gets another try at ${fp}, with what SonarQube found`);
    } else {
      job.log("FIX", `Tirion gets another try at ${fp}, with what the last new hire hit`);
    }
  }
}

export async function tirionTurn(job: Job): Promise<Answer> {
  git(job, "reset", "-q", "--hard");
  git(job, "clean", "-fdq");

  if (isTirionTurnDone(job)) {
    return { next: "go" };
  }

  const beforeSha = headSha(job);

  const models = fixModels();
  if (models.length > 0 && models.every((m) => isResting(job.state.nightId, m))) {
    waitTheFix(job);
  }

  if (!takeSession(job.state.nightId)) {
    job.log("FIX", `Tirion's budget for tonight (${tirionBudget()} sessions) is used up; ${job.state.fp} goes to the morning report`);
    saveRecord(job, { status: "needs-you", reason: "Tirion budget for the night used up" });
    return { next: "stop" };
  }

  const turn = lastTurn(job) + 1;
  logStart(job, turn);

  const taskText = await buildTaskText(job, turn - 1);
  const result = await tryModels(job, taskText);
  if (!result) {
    waitTheFix(job);
  }

  saveTirionRecord(job, result, turn);

  const porcelain = git(job, "status", "--porcelain").out.trim();
  const changed = porcelain.length > 0 || headSha(job) !== beforeSha;
  if (!changed) {
    job.log("FIX", `Tirion made no change for ${job.state.fp} (${result.status}); handing to you`);
    saveRecord(job, { status: "needs-you", reason: "Tirion made no change" });
    return { next: "stop" };
  }

  commitChange(job, turn);
  return { next: "go" };
}
