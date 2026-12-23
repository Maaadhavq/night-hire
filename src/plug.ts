// The pull-the-plug test: a small night is killed twice with kill -9 and started again, and its log proves that nothing ran twice.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { proofOf, readEvents, type Proof } from "./proof.js";
import { openNightLog } from "./log.js";
import { runNight } from "./plug/night.js";
import { loadJson } from "./state.js";

const BY_HAND = path.join(os.tmpdir(), "night-hire-plug-by-hand");
const CUT_OFF = [2, 5]; // the setups that are cut off, counted over all starts

/** For a person who pulls the plug: a night that is over makes room for a new one, one that was cut off goes on. */
function startOver(dir: string, print: (l: string) => void) {
  const night = loadJson(path.join(dir, "work", "shift.json"), null);
  const over = night && readEvents(path.join(dir, "runs", night.nightId, "events.jsonl")).some((e) => e.kind === "END");
  if (over) fs.rmSync(dir, { recursive: true, force: true });
  print(`This is process ${process.pid}. Pull the plug whenever you like: kill -9 ${process.pid}, close the window, or switch off the machine.`);
  print("The same command goes on afterwards.");
}

/** Starts the night as a program, kills it twice, and starts it again each time. */
async function pullThePlug(dir: string, setupMs: number, real: boolean, print: (l: string) => void): Promise<Proof> {
  let kills = 0, plans = 0;
  const run = () => new Promise<number | null>((res, rej) => {
    let last = "";
    const args = ["--import", "tsx", path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.ts"), "plug", "--by-hand", "--dir", dir, "--setup-ms", String(setupMs)];
    if (real) args.push("--real");
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"], cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), "..") });
    child.stdout.on("data", (d) => {
      const lines = (last + d).split("\n");
      last = lines.pop() ?? "";
      for (const l of lines) {
        print(l);
        if (l.includes("3/5 plan") && CUT_OFF.includes(++plans)) {
          setTimeout(() => child.kill("SIGKILL"), setupMs / 2);
          child.once("close", () => {
            const night = loadJson(path.join(dir, "work", "shift.json"), null);
            openNightLog(night.nightId, path.join(dir, "runs")).event("CHAOS", null, null, `planned kill -9 #${++kills} of process ${child.pid}, in the middle of a setup`);
            print(`>>> kill -9 ${child.pid}   The crew is gone, in the middle of a setup. Starting it again...`);
            // "close" also answers the promise below: the next start comes after this note
          });
        }
      }
    });
    child.on("close", (code) => (code === 0 || code === null) ? res(code) : rej(new Error(`The night ended with exit code ${code}.`)));
  });
  let code: number | null = null;
  while (code === null) code = await run(); // null: it was killed, so it starts again
  const night = loadJson(path.join(dir, "work", "shift.json"), null);
  const proof = proofOf(readEvents(path.join(dir, "runs", night.nightId, "events.jsonl")));
  if (proof.kills < 2 || proof.checks < 6) throw new Error(`This is no proof: ${proof.kills} of 2 kills and ${proof.checks} of 6 checks happened. The lines above say why.`);
  return proof;
}

export interface PlugOptions {
  byHand?: boolean;
  real?: boolean;
  setupMs?: number;
  dir?: string;
  print?: (line: string) => void;
}

/** Runs the pull-the-plug test. */
export async function runPlug(o: PlugOptions = {}): Promise<Proof> {
  const print = o.print ?? console.log;
  const dir = o.dir ?? (o.byHand ? BY_HAND : fs.mkdtempSync(path.join(os.tmpdir(), "nh-plug-")));
  if (o.byHand && !o.dir) startOver(dir, print);
  return o.byHand ? runNight({ dir, setupMs: o.setupMs ?? 2500, real: !!o.real, print }) : pullThePlug(dir, o.setupMs ?? 2500, !!o.real, print);
}
