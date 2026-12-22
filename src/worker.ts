import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  SubagentSupervisor,
  FileSubagentSessionStore,
  LocalSandbox,
  createShellSubagentProfile
} from "@future-agi/omega-core";

export interface RunTirionFixOptions {
  worktreeDir: string;
  task: string;
  timeoutSec: number;
  model: string;
  command?: string;
  /** Continue this Tirion session instead of starting a new one (after a per-minute limit, for example). */
  resume?: string;
}

export interface RunTirionFixResult {
  status: "succeeded" | "failed" | "timed_out" | "cancelled";
  sessionId: string;
  stdoutTail: string;
  durationMs: number;
}

export async function runTirionFix(options: RunTirionFixOptions): Promise<RunTirionFixResult> {
  const { worktreeDir, task, timeoutSec, model, command = "tirion", resume } = options;
  const lockPath = path.join(worktreeDir, ".night-hire-task.lock");

  // Set OMEGA_HOME if not set so store key can be created in temp/writable dir
  if (!process.env.OMEGA_HOME) {
    process.env.OMEGA_HOME = path.join(os.homedir(), ".omega");
  }

  // Check lock
  try {
    const lockContent = await fs.readFile(lockPath, "utf-8");
    const pid = parseInt(lockContent.trim(), 10);
    if (!isNaN(pid)) {
      try {
        process.kill(pid, 0);
        throw new Error(`Another Tirion is still editing this worktree (pid ${pid})`);
      } catch (err: any) {
        if (err.code === "EPERM") {
          throw new Error(`Another Tirion is still editing this worktree (pid ${pid})`);
        }
      }
    }
  } catch (err: any) {
    if (err.code && err.code !== "ENOENT") {
      throw err;
    }
  }

  await fs.writeFile(lockPath, String(process.pid));

  const sessionsStorePath = path.resolve(worktreeDir, "../tirion-sessions.json");
  const store = new FileSubagentSessionStore(sessionsStorePath);
  const supervisor = new SubagentSupervisor({ store });

  try {
    await supervisor.sweepStaleSessions();

    const sandbox = new LocalSandbox(worktreeDir);

    let cmdExec = command;
    let cmdArgs: string[] = [
      ...(resume ? ["--resume", resume] : ["--mode", "build"]),
      "--prompt", task,
      "--prompt-permission-mode", "fail-on-ask",
      "--build-provider-profile", "google",
      "--build-base-model", model,
      "--reasoning-effort", "low",
      "--no-subagents",
      "-C", worktreeDir
    ];

    if (command !== "tirion" && command.includes(" ")) {
      const parts = command.split(" ");
      cmdExec = parts[0];
      cmdArgs = [...parts.slice(1), ...cmdArgs];
    }

    const profile = createShellSubagentProfile({
      command: cmdExec,
      args: cmdArgs,
      timeoutMs: timeoutSec * 1000,
      env: {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? "",
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        OMEGA_HOME: process.env.OMEGA_HOME ?? "",
      }
    });

    const startTime = Date.now();
    const session = await supervisor.start({
      profile,
      sandbox,
      task,
      timeoutMs: timeoutSec * 1000,
    });

    const finishedSession = await supervisor.wait(session.id);
    const durationMs = Date.now() - startTime;

    const resultStatus = finishedSession.status;
    const statusMap: Record<string, "succeeded" | "failed" | "timed_out" | "cancelled"> = {
      succeeded: "succeeded",
      failed: "failed",
      timed_out: "timed_out",
      cancelled: "cancelled",
    };
    const finalStatus = statusMap[resultStatus] ?? "failed";

    const stdout = finishedSession.result?.stdout ?? "";
    // Keep the end of everything Tirion said, errors included, so a stop can be explained in the night log.
    const stdoutTail = `${stdout}\n${finishedSession.result?.stderr ?? ""}\n${finishedSession.error ?? ""}`.trim().slice(-1500);

    const outputText = stdout + (finishedSession.result?.stderr ?? "") + (finishedSession.error ?? "");
    const match = outputText.match(/sess_[a-z0-9]+/);
    const sessionId = match ? match[0] : finishedSession.id;

    return {
      status: finalStatus,
      sessionId,
      stdoutTail,
      durationMs,
    };
  } finally {
    try {
      await fs.unlink(lockPath);
    } catch {}
    supervisor.dispose();
  }
}
