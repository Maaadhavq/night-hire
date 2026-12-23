// The command line: one table of commands. Each loads what it needs, because "plug" sets the night's folders before anything reads them.
import fs from "node:fs";

type Command = {
  name: string;
  about: string;
  run: (args: string[]) => Promise<void>;
};

function has(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function option(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function getNightId(args: string[]): Promise<string | null> {
  const id = option(args, "--night");
  if (id) return id;

  try {
    const { workDir } = await import("./paths.js");
    const { loadJson } = await import("./state.js");
    const shift = loadJson(`${workDir}/shift.json`, null);
    if (shift && shift.nightId) {
      return shift.nightId;
    }
  } catch {
    // ignore
  }
  return null;
}

async function runShiftCommand(args: string[]) {
  const { runShift } = await import("./shift.js");
  const { tryFix, giveTicket } = await import("./fixer.js");
  const hours = Number(option(args, "--hours") ?? "6.5");
  const mode = (option(args, "--mode") as "fix" | "check") ?? "fix";
  const watchMinutes = process.env.NIGHT_HIRE_WATCH_MIN ? Number(process.env.NIGHT_HIRE_WATCH_MIN) : undefined;
  const recheckHours = process.env.NIGHT_HIRE_RECHECK_HOURS ? Number(process.env.NIGHT_HIRE_RECHECK_HOURS) : undefined;

  const { nightId, checks } = await runShift({
    hours,
    mode,
    onFailure: tryFix,
    onPass: giveTicket,
    watchMinutes,
    recheckHours,
  });
  console.log(`shift ${nightId}: ${checks} checks`);
}

async function runReportCommand(args: string[]) {
  const nightId = await getNightId(args);
  if (!nightId) {
    console.error("There is no night yet. Start one, or name one with --night <id>.");
    process.exit(1);
  }

  const { runsDir } = await import("./paths.js");
  const eventsFile = `${runsDir}/${nightId}/events.jsonl`;

  if (!fs.existsSync(eventsFile)) {
    console.error(`There is no night ${nightId} in ${runsDir}.`);
    process.exit(1);
  }

  const { buildMorningReport } = await import("./report.js");
  const { workDir } = await import("./paths.js");
  const { markdown } = buildMorningReport({
    nightId,
    runsDir,
    workDir,
  });
  console.log(markdown);
}

async function runProofCommand(args: string[]) {
  const nightId = await getNightId(args);
  if (!nightId) {
    console.error("There is no night yet. Start one, or name one with --night <id>.");
    process.exit(1);
  }

  const { runsDir } = await import("./paths.js");
  const eventsFile = `${runsDir}/${nightId}/events.jsonl`;

  if (!fs.existsSync(eventsFile)) {
    console.error(`There is no night ${nightId} in ${runsDir}.`);
    process.exit(1);
  }

  const { proofWords, proofOf, readEvents } = await import("./proof.js");
  const { chainWords, verifyChain } = await import("./log.js");

  const events = readEvents(eventsFile);
  const proof = proofOf(events);
  console.log(proofWords(proof));

  const chain = verifyChain(eventsFile);
  console.log(`${nightId}: ${chainWords(chain)}`);
  if (!chain.ok) {
    process.exit(2);
  }
}

async function runVerifyCommand(args: string[]) {
  const nightId = await getNightId(args);
  if (!nightId) {
    console.error("There is no night yet. Start one, or name one with --night <id>.");
    process.exit(1);
  }

  const { runsDir } = await import("./paths.js");
  const eventsFile = `${runsDir}/${nightId}/events.jsonl`;

  if (!fs.existsSync(eventsFile)) {
    console.error(`There is no night ${nightId} in ${runsDir}.`);
    process.exit(1);
  }

  const { chainWords, verifyChain } = await import("./log.js");
  const chain = verifyChain(eventsFile);
  console.log(`${nightId}: ${chainWords(chain)}`);
  if (!chain.ok) {
    process.exit(2);
  }
}

async function runPlugCommand(args: string[]) {
  const { runPlug } = await import("./plug.js");
  const result = await runPlug({
    byHand: has(args, "--by-hand"),
    real: has(args, "--real"),
    dir: option(args, "--dir"),
    setupMs: option(args, "--setup-ms") ? Number(option(args, "--setup-ms")) : undefined,
  });

  if (result.repeated.length > 0) {
    process.exit(1);
  }
}

async function runNoteCommand(args: string[]) {
  const kind = args[1];
  const message = args.slice(2).join(" ");
  if (!kind || !message) {
    console.error("A note needs its kind and its words: note <KIND> <message>");
    process.exit(1);
  }

  const nightId = await getNightId(args);
  if (!nightId) {
    console.error("There is no night yet. Start one, or name one with --night <id>.");
    process.exit(1);
  }

  const { openNightLog } = await import("./log.js");
  const { runsDir } = await import("./paths.js");
  const log = openNightLog(nightId, runsDir);
  log.event(kind, null, null, message);
}

const COMMANDS: Command[] = [
  {
    name: "shift [--hours 6.5] [--mode fix|check]",
    about: "run a night",
    run: runShiftCommand,
  },
  {
    name: "report [--night <id>]",
    about: "the morning letter of a night",
    run: runReportCommand,
  },
  {
    name: "proof [--night <id>]",
    about: "what a night's log proves: kills, restarts, and nothing done twice",
    run: runProofCommand,
  },
  {
    name: "verify [--night <id>]",
    about: "check the hash chain of a night's log",
    run: runVerifyCommand,
  },
  {
    name: "plug [--by-hand] [--real] [--dir <dir>] [--setup-ms <n>]",
    about: "pull the plug on a small night, twice, without keys or containers",
    run: runPlugCommand,
  },
  {
    name: "note <KIND> <message>",
    about: "adds an event to the current night's log (the night runner uses it)",
    run: runNoteCommand,
  },
];

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    for (const cmd of COMMANDS) {
      console.log(`  ${cmd.name.padEnd(60)}${cmd.about}`);
    }
    return;
  }

  const cmdName = args[0];
  const command = COMMANDS.find((c) => c.name.split(" ")[0] === cmdName);

  if (!command) {
    for (const cmd of COMMANDS) {
      console.log(`  ${cmd.name.padEnd(60)}${cmd.about}`);
    }
    process.exit(1);
  }

  try {
    await command.run(args);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

await main().catch(console.error);
