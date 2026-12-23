Build `src/report/diary.ts`: the night as a short diary, told by the new hire in the first person. It makes the morning letter fun to read, and every line stands for a real event of the night log.
Read `src/report/night.ts`, `src/report/words.ts` and `tests/report-diary.test.ts`.

## It exports

- `interface Entry { time: string; text: string }`: `time` as "02:04" (from `words.ts`).
- `unreachable(message: string): boolean`: the message says that GitHub could not be reached: `git clone failed`, and after it one of `unable to access`, `could not resolve`, `couldn't connect`, `timeout`, `timed out` (any case, also on a later line). The letter uses it too.
- `diary(night: Night): Entry[]`, in the order of the night. Leave out what did not happen:

| Event | Text |
| --- | --- |
| the first START | First day. Nobody is here to ask, so I read the README. |
| the first RESULT that begins "fail: ", but not for `no-setup-steps`, `crew-error` or `network` | beacon does not start, and I did exactly what the README says. |
| the first PR | The first fix is ready: beacon. New hires who had never seen it got through. |
| the first TICKET that begins "first ticket" | job-finder works, so I ask for something to do: one small problem from SonarQube's list. |
| each CHAOS, three at most | see below |
| the first WAIT that begins "no internet"; in a night without one, the first of two or more ERRORs that are `unreachable` | The internet is gone. No project is to blame for that. |
| the first WAIT after it that begins "the internet is back" | The internet is back, and so am I. |
| the last END | End of my shift. Tomorrow is my first day again. |

A kill begins with "Somebody pulls my plug (`kill -9`)." the first time and "And again." after that. Then comes what happened before the next CHAOS (or the end of the log):
- a RESUME whose message says "skipped 3 finished step(s)", with at least one: " I come back and go on with beacon in the middle: 3 steps are done, and stay done." (one: "1 step is done, and stays done.");
- otherwise, with a RESTART that begins "picked up": " I come back, and nothing is lost.";
- otherwise nothing more.

Tests: `node --import tsx --test tests/report-diary.test.ts tests/report-night.test.ts`
