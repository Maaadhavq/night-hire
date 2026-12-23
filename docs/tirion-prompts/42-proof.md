Build `src/proof.ts`: it reads a night's log and says whether finished work was ever done twice. It trusts the log, not what the crew says about its own restarts.
Type-only or Node imports; nothing else from `src/`.

- `interface LogEvent { kind: string; repo: string | null; step: string | null; msg: string; data?: unknown }`
- `interface Proof { kills: number; restarts: number; resumed: number; checks: number; steps: number; repeated: string[] }`
- `readEvents(file): LogEvent[]`: one JSON event per line. No file: `[]`. A line that a kill cut off is left out.
- `proofOf(events): Proof` goes through the events once, in order. Checks run one after the other, so every STEP belongs to the check that is running:
  - `CHAOS` counts a kill. `RESTART` that begins with "picked up" counts a restart (the night runner's own RESTART note does not). `RESUME` counts a check that went on in the middle, but not one that begins with "continued the fix".
  - `STEP`: the message begins with the step's name ("clone: abc1234", "attempt on python:3.14-slim: …"). A name that this check already had goes to `repeated`: `<project>: "<step>" ran again after it was finished`; the project is the last part of `repo`,
    a name or a path ("me/app", "file:///tmp/x/app", on Windows "file://C:\x\app").
  - `RESULT` ends the check. The same `data.runId` a second time goes to `repeated`: `<runId> was checked twice`.
  - `ERROR` ends the check too: it was given up, and the next one starts from the beginning.
- `proofWords(proof): string`, two lines, for example:

```
3 planned kills, 3 restarts, 2 checks went on at the step that was cut off.
117 checks with 585 steps. Finished work that ran again: none.
```

One of a thing has no "s". Repeated work is listed instead of "none", separated by "; ". A night without a finished check proves nothing:
"No check was finished in this night, so there is nothing to prove."

Tests: `node --import tsx --test tests/proof.test.ts`
