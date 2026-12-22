// Night Hire command line: shift, note, report, verify, replay.
import { runsDir, workDir } from "./paths.js";
import { loadJson } from "./state.js";
import path from "node:path";
import { openNightLog, verifyChain } from "./log.js";
import { runShift, shiftStatePath } from "./shift.js";
import { buildMorningReport } from "./report.js";

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

const command = process.argv[2];

async function main() {
  if (command === "replay") {
    const { runReplay } = await import("./replay.js");
    await runReplay();
    return;
  }
  if (command === "shift") {
    const hours = Number(arg("hours", "6.5"));
    const mode = (arg("mode", "fix") as "check" | "fix") ?? "fix";
    let onFailure;
    if (mode === "fix") {
      try {
        const fixerModule = "./fixer.js"; // optional module: the shift still checks if fix mode is absent
        const fixer: any = await import(fixerModule);
        onFailure = fixer.tryFix;
      } catch {
        onFailure = undefined; // fix mode not built yet: the shift still checks
      }
    }
    const r = await runShift({
      hours, mode, onFailure,
      // Tests shorten these; the night uses the defaults (look every 10 min, re-check after 2 h).
      watchMinutes: Number(process.env.NIGHT_HIRE_WATCH_MIN) || undefined,
      recheckHours: Number(process.env.NIGHT_HIRE_RECHECK_HOURS) || undefined,
    });
    console.log(`shift ${r.nightId}: ${r.checks} checks`);
    return;
  }
  if (command === "note") {
    // Append an event to the current night's log (used by the supervisor for RESTART and CHAOS notes).
    const shift = loadJson(shiftStatePath(), null);
    if (!shift) throw new Error("no shift in progress");
    const kind = process.argv[3] ?? "NOTE";
    const msg = process.argv.slice(4).join(" ");
    openNightLog(shift.nightId, runsDir).event(kind, null, null, msg);
    return;
  }
  if (command === "report") {
    const shift = loadJson(shiftStatePath(), null);
    const nightId = arg("night") ?? shift?.nightId;
    if (!nightId) throw new Error("no night to report on");
    const out = buildMorningReport({ nightId, runsDir, workDir });
    console.log(out.markdown);
    return;
  }
  if (command === "verify") {
    // Check the night's hash chain: every event in events.jsonl carries the SHA-256 of the line before it.
    const shift = loadJson(shiftStatePath(), null);
    const nightId = arg("night") ?? shift?.nightId;
    if (!nightId) throw new Error("no night to verify");
    const r = verifyChain(path.join(runsDir, nightId, "events.jsonl"));
    console.log(r.ok ? `${nightId}: hash chain intact (${r.lines} events)` : `${nightId}: hash chain BROKEN at event ${r.brokenAt}`);
    if (!r.ok) process.exitCode = 2;
    return;
  }
  console.log("usage: tsx src/cli.ts shift [--hours 6.5] [--mode fix|check] | note <KIND> <message> | report [--night <id>] | verify [--night <id>] | replay");
}

main().catch((err) => {
  console.error(err?.stack ?? err);
  process.exit(1);
});
