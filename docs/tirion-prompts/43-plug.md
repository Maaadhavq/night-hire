Build the pull-the-plug test that anyone can run without keys or containers, in three small files, and write the command line again.
A small night of three projects runs on two versions of Python. It is killed twice with `kill -9` in the middle of a setup, and afterwards its own log proves that nothing that was finished ran again.
Each file begins with the lines given in its section, exactly. What they import exists already: never write a stand-in for it. Strings are in double quotes. No function is longer than about 25 lines, and nothing else is exported than what is named here.

## `src/plug/container.ts`

```ts
// A container that is only played, so the pull-the-plug test needs no Podman.
import fs from "node:fs";
import path from "node:path";
import type { RunOpts, RunResult } from "../podman.js";
```

`export async function playedContainer(o: RunOpts, setupMs: number): Promise<RunResult>` answers like a container.
- It waits `setupMs`: `await new Promise((resolve) => setTimeout(resolve, setupMs));`
- `const has = (file: string, text: string) => fs.existsSync(path.join(o.repoDir, file)) && fs.readFileSync(path.join(o.repoDir, file), "utf8").includes(text);`
- When `has("requirements.txt", "pydantic==2.10.4")` and `o.image.includes("3.14")`, the setup fails, with pip's own words:
  `{ exitCode: 1, timedOut: false, durationMs: setupMs, stdoutTail: "", stderrTail: PIP_WORDS, lastStep: 1 }`, and `PIP_WORDS` is a constant with these three lines, joined by `"\n"`:
  `error: failed-wheel-build-for-install`, `× Failed to build installable wheels for some pyproject.toml based projects`, `╰─> pydantic-core`
- Every other one passes: `exitCode: 0`, an empty `stderrTail`, `lastStep: 2`, and `ready` is `"the app answered on port 5000"` when `has("app.py", "")`, else `""`.

## `src/plug/night.ts`

```ts
// The small night of the pull-the-plug test: three projects on two versions of Python, run in this process.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chainWords, verifyChain } from "../log.js";
import { proofOf, proofWords, readEvents, type Proof } from "../proof.js";
import { playedContainer } from "./container.js";
import type { ShiftOptions } from "../shift.js";
```

`export async function runNight(o: { dir: string; setupMs: number; real: boolean; print: (line: string) => void }): Promise<Proof>` runs the small night in this process, in the folder `o.dir`.
- `src/paths.ts` reads its folders when it is first imported. So first set `process.env.NIGHT_HIRE_WORK_DIR` (`work` in `o.dir`), `NIGHT_HIRE_RUNS_DIR` (`runs`), `OMEGA_TOOL_JOURNAL_DIR` (`journal`) and `NIGHT_HIRE_MODEL` (`"echo"`), and only then `const { runShift } = await import("../shift.js");`.
- The projects are the folders in `examples/plug`, which is `path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "examples", "plug")`. Each is a target `{ repo: "file://" + path.join(examples, name), lang: "python" as const }`.
- `runShift` gets one object: `hours: 1, rounds: 1, mode: "check"`, the targets, `images: () => ["docker.io/library/python:3.13-slim", "docker.io/library/python:3.14-slim"]`, `say: sayTo(o.print)`, and last `...(o.real ? {} : playedParts(o.setupMs))`. It returns `{ nightId }`.
- `const playedParts = (setupMs: number): Partial<ShiftOptions> => ({ deps: { run: (r) => playedContainer(r, setupMs), mentor: async () => null }, sweep: async () => {} });`
- `sayTo(print)` returns the function `say: NonNullable<ShiftOptions["say"]>`, so `(kind, repo, step, msg) => …`, which prints one event as `<time>  <kind, 8 wide><project, 13 wide><step> <message>`. The time is India's on every computer: `new Date().toLocaleTimeString("en-IN", { hourCycle: "h23", timeZone: "Asia/Kolkata" })`.
  The project's name is the last part of its path, on Windows too: `(repo ?? "").split(/[\\/]/).pop() ?? ""`. Kind and project get their width with `padEnd`.
- At the end `return showProof(path.join(o.dir, "runs", nightId), o.print);`, a function of its own, `function showProof(folder: string, print: (line: string) => void): Proof`: `const file = path.join(folder, "events.jsonl");`. It prints `The proof, read from the night's log:`, then `proofWords(proof)` with `const proof = proofOf(readEvents(file));`,
  then with `const chain = verifyChain(file)`: `The log is complete: each of its <chain.lines> events carries the hash of the one before.` when `chain.ok` and `chain.forks` is empty, else `The log: <chainWords(chain)>.`, and last the path of the folder's `night-shift.log`. It returns the proof.

## `src/plug.ts`

```ts
// The pull-the-plug test: a small night is killed twice with kill -9 and started again, and its log proves that nothing ran twice.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { openNightLog } from "./log.js";
import { runNight } from "./plug/night.js";
import { proofOf, readEvents, type Proof } from "./proof.js";
import { loadJson } from "./state.js";
```

`export interface PlugOptions { byHand?: boolean; real?: boolean; setupMs?: number; dir?: string; print?: (line: string) => void }` and
`export async function runPlug(o: PlugOptions = {}): Promise<Proof>`. `setupMs` is 2500 and `print` is `console.log` when they aren't given.
- **`byHand`**: a person pulls the plug. It returns `runNight({ dir, setupMs, real, print })`. Without `o.dir` the folder is `path.join(os.tmpdir(), "night-hire-plug-by-hand")`, so the same command goes on with the same night; before it runs, `startOver(dir)` deletes that folder when its night is over (its events have one of the kind `END`),
  and two lines are printed: `This is process <process.pid>. Pull the plug whenever you like: kill -9 <process.pid>, close the window, or switch off the machine.` and `The same command goes on afterwards.` With `o.dir` none of that happens.
- **Else** the program pulls it. The folder is `o.dir` or a new one, `fs.mkdtempSync(path.join(os.tmpdir(), "night-hire-plug-"))`. `startNight` starts the night as a program of its own and answers when it has ended, with its exit code, or null when it was killed:
  `spawn(process.execPath, ["--import", "tsx", "src/cli.ts", "plug", "--by-hand", "--dir", dir, "--setup-ms", String(setupMs), ...(real ? ["--real"] : [])], { cwd: root, stdio: ["ignore", "pipe", "inherit"] })`, where `root` is the repository's folder, `path.join(path.dirname(fileURLToPath(import.meta.url)), "..")`.
  Its lines go on to `print` one by one: `createInterface({ input: child.stdout })` from `node:readline`, `on("line", …)`. The setups that are cut off are counted over all starts: `const CUT_OFF = [2, 5];`. When a line has `3/5 plan` and `CUT_OFF.includes(++plans)`, then `setTimeout(() => child.kill("SIGKILL"), setupMs / 2)`: that is the middle of a setup.
  `const [code] = await once(child, "close");` from `node:events` waits for its end.
- After each kill, `CHAOS` with `planned kill -9 #<n> of process <pid>, in the middle of a setup` goes into the night's log, `openNightLog(nightId, path.join(dir, "runs")).event("CHAOS", null, null, …)`; the night's id is in `<dir>/work/shift.json` (`loadJson`). Then `>>> kill -9 <pid>   The crew is gone, in the middle of a setup. Starting it again...` is printed, and the night starts again, until one ends by itself.
- A night that ends by itself with another exit code than 0 is an error. Fewer than 2 kills or 6 checks in the proof (`proofOf(readEvents(…))` of the night's `events.jsonl`) is an error too: `This is no proof: 1 of 2 kills and 0 of 6 checks happened. The lines above say why.` Else return the proof.

## `src/cli.ts`

```ts
// The command line: one table of commands. Each loads what it needs, because "plug" sets the night's folders before anything reads them.
import fs from "node:fs";
import path from "node:path";
import { chainWords, openNightLog, verifyChain } from "./log.js";
import { proofOf, proofWords, readEvents } from "./proof.js";
import { loadJson } from "./state.js";
```

One table of commands: `const COMMANDS: Record<string, { about: string; run: (args: string[]) => Promise<void> }>`. `main()` takes the first argument as the command's name and gives the rest to `run`. Without a known command it prints them all, as `  <name> <about>`. An error goes to stderr with `process.exitCode = 1`. The file ends with `await main();`.
No static import of `./paths.js`, or of anything that imports it: each command loads what it needs with `await import(…)`, because `plug` sets the folders first.
`about` is one line a person understands, with the command's options, like `run a night: --hours 6.5 --mode fix|check`.

| Command | What it does |
| --- | --- |
| `shift [--hours 6.5] [--mode fix\|check]` | `runShift` with `onFailure: tryFix` and `onPass: giveTicket` from `src/fixer.ts`; `watchMinutes` and `recheckHours` from `NIGHT_HIRE_WATCH_MIN` and `NIGHT_HIRE_RECHECK_HOURS` if set. Without `--mode` it is `fix`. Prints `shift <nightId>: <n> checks` |
| `report [--night <id>]` | prints the Markdown of `buildMorningReport` |
| `proof [--night <id>]` | prints `proofWords`, then what `verify` prints |
| `verify [--night <id>]` | `<nightId>: ` and the `chainWords` of the night's events; exit code 2 when the chain is broken |
| `plug [--by-hand] [--real] [--dir <dir>] [--setup-ms <n>]` | `runPlug`; exit code 1 when something ran twice |
| `note <KIND> <message>` | adds an event to the current night's log (the night runner uses it) |

`report`, `proof` and `verify` begin with the same helper, `async function nightOf(args)`, which returns `{ nightId, events, runsDir, workDir }` (`events` is the path of its `events.jsonl`). The night is `--night`, else the one in `<workDir>/shift.json`; without one: "There is no night yet. Start one, or name one with --night <id>."
A night without an `events.jsonl` is an error too: `There is no night <id> in <runsDir>.`

Tests: `node --import tsx --test tests/plug.test.ts tests/kill-resume.test.ts`
