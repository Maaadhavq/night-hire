Write the night's log again (`src/log.ts`), so that several programs can write into it. The night of 23 December showed why: the night runner noted a kill and a restart in the same millisecond, as two programs, and both events carry the hash of the same event before them.
Only Node imports.

- `interface NightLog { event(kind: string, repo: string | null, step: string | null, msg: string, data?: unknown): void }`
- `openNightLog(nightId, runsDir): NightLog` makes the folder `<runsDir>/<nightId>`. Each call of `event` works like this, and never keeps anything in memory for the next one:
  1. It takes the lock `<folder>/events.lock`: a file created with the flag `wx` that holds this process's id. While another program has it, wait 5 ms and try again. `event` is not async, so wait with
     `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)`. On Windows, creating a file that is just being deleted fails with EPERM or EBUSY instead of EEXIST: wait then too. Any other error is thrown.
     The lock of a killed program is removed and taken: its id is no longer running (`process.kill(pid, 0)` throws ESRCH), or the lock is older than 10 seconds, because after a power cut the id can belong to another program.
  2. It reads the last line of `events.jsonl` from the file: another program may have written since.
  3. A kill can leave half a line at the end, without a line break. That half is cut off the file, and an event `REPAIR` comes first: `took out a line that was cut off (14 characters)`.
  4. It appends the event to `events.jsonl` as one line of JSON: `{ seq, ts, kind, repo, step, msg, data, prev }`. `seq` counts from 1, `ts` is the time as an ISO string, `prev` is the SHA-256 (hex) of the whole line before it, `"genesis"` for the first event.
  5. It appends the same to `night-shift.log`, for people: `2026-12-23 04:05:24 IST  STEP      me/app                    1/5         clone: abc1234`. The time is India's (UTC+5:30); then kind (8 wide), project (24 wide) and step (10 wide), `-` when there is none, and the message, with two spaces between them.
     If that file ends in the middle of a line, begin with a line break.
  6. It removes the lock, also when something failed.
- `interface Chain { ok: boolean; lines: number; forks: number[]; brokenAt?: number }` and `verifyChain(file): Chain`: does every event carry the hash of the line before it? `lines` is the number of all events.
  - An event with another `prev` than that is a fork when it names the same event as its neighbour before it does: two programs wrote in the same moment. Its number (counted from 1) goes to `forks`, and the check goes on.
  - Anything else, or a line that is no JSON, is a break: `ok: false` and `brokenAt`, the number of that event. No file or no event: `{ ok: false, lines: 0, forks: [], brokenAt: 1 }`.
- `chainWords(chain): string`, one of these (several forks: "but for 2 forks: …; …"):

```
hash chain intact (4 events)
hash chain intact (5 events), but for one fork: events 3 and 4 were written in the same moment by two programs, and both carry the hash of event 2, so no later event vouches for event 3
hash chain BROKEN at event 3: the event before it was changed or is missing
```

Tests: `node --import tsx --test tests/log-writers.test.ts tests/log.test.ts`
