// The small night of the pull-the-plug test: three projects on two versions of Python, run in this process.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chainWords, verifyChain } from "../log.js";
import { proofOf, proofWords, readEvents, type Proof } from "../proof.js";
import { playedContainer } from "./container.js";
import type { ShiftOptions } from "../shift.js";

export async function runNight(o: { dir: string; setupMs: number; real: boolean; print: (line: string) => void }): Promise<Proof> {
  const examples = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "examples",
    "plug"
  );
  const targets = await Promise.all(
    fs.readdirSync(examples).map(async (name) => {
      const repo = path.join(examples, name);
      return {
        repo: "file://" + repo,
        lang: "python" as const
      };
    })
  );

  process.env.NIGHT_HIRE_WORK_DIR = path.join(o.dir, "work");
  process.env.NIGHT_HIRE_RUNS_DIR = path.join(o.dir, "runs");
  process.env.OMEGA_TOOL_JOURNAL_DIR = path.join(o.dir, "journal");
  process.env.NIGHT_HIRE_MODEL = "echo";
  const { runShift } = await import("../shift.js"); // only now: it reads these folders
  const { nightId } = await runShift({
    hours: 1,
    rounds: 1,
    mode: "check",
    targets,
    images: () => ["docker.io/library/python:3.13-slim", "docker.io/library/python:3.14-slim"],
    say: sayTo(o.print),
    ...(o.real ? {} : playedParts(o.setupMs))
  });

  return showProof(path.join(o.dir, "runs", nightId), o.print);
}

function sayTo(print: (line: string) => void): ShiftOptions['say'] {
  return (kind, repo, step, msg) => {
    const time = new Date().toLocaleTimeString("en-IN", { hourCycle: "h23", timeZone: "Asia/Kolkata" });
    const project = path.basename(repo ?? "");
    print(`${time}  ${kind.padEnd(8)}${project.padEnd(13)}${step ?? ""} ${msg}`);
  };
}

function playedParts(setupMs: number): Partial<ShiftOptions> {
  return {
    deps: {
      run: (r) => playedContainer(r, setupMs),
      mentor: async () => null
    },
    sweep: async () => {}
  };
}

function showProof(folder: string, print: (line: string) => void): Proof {
  const file = path.join(folder, "events.jsonl");
  const proof = proofOf(readEvents(file));
  const chain = verifyChain(file);
  print("The proof, read from the night's log:");
  print(proofWords(proof));
  if (chain.ok && chain.forks.length === 0) {
    print(`The log is complete: each of its ${chain.lines} events carries the hash of the one before.`);
  } else {
    print(`The log: ${chainWords(chain)}.`);
  }
  print(path.join(folder, "night-shift.log"));
  return proof;
}
