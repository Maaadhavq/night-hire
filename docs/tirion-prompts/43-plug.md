Build the pull-the-plug test that anyone can run without keys or containers (`src/plug.ts`), and write the command line again (`src/cli.ts`).
Read `src/shift.ts`, `src/proof.ts`, `src/log.ts` (`openNightLog`, `verifyChain`, `chainWords`), `tests/plug.test.ts`, and the three projects in `examples/plug/`.

## `src/plug.ts`

`runPlug(o: PlugOptions = {}): Promise<Proof>`. Options, all optional: `byHand`, `real`, `setupMs` (how long a played setup takes, default 2500), `dir`, `print(line)` (default `console.log`).

**The night** (`byHand: true`) runs in this process, in the folder `dir`: `work`, `runs` and `journal` in it. `src/paths.ts` reads its folders when it is first imported. So first set `NIGHT_HIRE_WORK_DIR`, `NIGHT_HIRE_RUNS_DIR`, `OMEGA_TOOL_JOURNAL_DIR` and
`NIGHT_HIRE_MODEL` ("echo"), and only then `await import("./shift.js")`. Everything else here may only import from `log.ts`, `state.ts`, `proof.ts` and types.
- It has to work on Windows too: a project's name is the last part of its path, whatever the separator.
- `runShift` with `hours: 1`, `rounds: 1`, `mode: "check"`, the three examples as `file://` targets (python), and the images `docker.io/library/python:3.13-slim` and `…3.14-slim`.
- The container is played, unless `real`: wait `setupMs`, then answer like a container (`RunResult`). A project whose `requirements.txt` has `pydantic==2.10.4` fails on 3.14 at step 1 with exit code 1 and pip's own words on stderr:
  `error: failed-wheel-build-for-install`, `× Failed to build installable wheels for some pyproject.toml based projects`, `╰─> pydantic-core`. All others pass at step 2; one that has an `app.py` also says `ready: "the app answered on port 5000"`. The mentor answers null, `sweep` does nothing.
- Every event is printed as `<HH:MM:SS, India time>  <kind, 8 wide><project, 13 wide><step> <message>`.
- At the end print `The proof, read from the night's log:`, `proofWords(...)`, `The log is complete: each of its <n> events carries the hash of the one before.` (with a fork or a break instead: `The log: <chainWords>.`), and the path of `night-shift.log`. Return the proof.
- Without `dir` the folder is `<os.tmpdir()>/night-hire-plug-by-hand`, so the same command goes on with the same night. A night that has its END event is deleted first. Then print which process this is, that the person can pull the plug whenever they like
  (`kill -9 <pid>`, close the window, switch off the machine), and that the same command goes on afterwards.

**Pulling the plug** (without `byHand`): a new temporary folder (or `dir`). Start the night as a program of its own: `process.execPath --import tsx <this folder>/cli.ts plug --by-hand --dir <dir> --setup-ms <n>` (and `--real`), in the repository's folder, and pass its lines on to `print`.
Kill it with SIGKILL half a `setupMs` after the second line that contains "3/5 plan", so in the middle of a setup, and again after the fifth such line (counted over all starts). After each kill add `CHAOS`,
`planned kill -9 #<n> of process <pid>, in the middle of a setup`, to its log (the night's id is in `<dir>/work/shift.json`), print `>>> kill -9 <pid>   The crew is gone, in the middle of a setup. Starting it again...`, and start it again. The third start runs to the end and prints the proof.
A night that ends by itself with an exit code other than 0 is an error. Fewer than 2 kills or 6 finished checks is an error too, `This is no proof: 1 of 2 kills and 0 of 6 checks happened. The lines above say why.` Return the proof.

## `src/cli.ts`

One table of commands (name, one line about it, function); without a known command print them all, as `  <name> <about>`. An error goes to stderr with exit code 1. No static import of `src/paths.ts`, or of anything that imports it: each command loads what it needs, because `plug` sets the folders first.

| Command | What it does |
| --- | --- |
| `shift [--hours 6.5] [--mode fix\|check]` | `runShift` with `onFailure: tryFix` and `onPass: giveTicket` from `src/fixer.ts`; `watchMinutes` and `recheckHours` from `NIGHT_HIRE_WATCH_MIN` and `NIGHT_HIRE_RECHECK_HOURS` if set. Prints `shift <nightId>: <n> checks` |
| `report [--night <id>]` | prints the Markdown of `buildMorningReport` |
| `proof [--night <id>]` | prints `proofWords`, then what `verify` prints |
| `verify [--night <id>]` | `<nightId>: ` and the `chainWords` of the night's events; exit code 2 when the chain is broken |
| `plug [--by-hand] [--real] [--dir <dir>] [--setup-ms <n>]` | `runPlug`; exit code 1 when something ran twice |
| `note <KIND> <message>` | adds an event to the current night's log (the night runner uses it) |

The night is `--night`, else the one in `<workDir>/shift.json`; without one: "There is no night yet. Start one, or name one with --night <id>." For `report`, `proof` and `verify` a night without an `events.jsonl` is an error too: `There is no night <id> in <runsDir>.`

Tests: `node --import tsx --test tests/plug.test.ts tests/kill-resume.test.ts`
