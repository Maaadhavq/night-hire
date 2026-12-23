A stranger who clones this repository finds the log of our night in `runs/`, but not what its checks found: those records stay in the work folder of the computer that ran the night. `report --night night-20261223-0204` wrote a letter with "0 first days at work, in 0 projects" there, over the real one.

In `src/report.ts`, `buildMorningReport`: when `readNight` finds no project, but the night's log has `RESULT` events, the night ran on another computer. Then nothing is written, and it throws an `Error` that says so in one sentence and names the folder with the letter from that morning (the command line prints the message of an error and nothing else).

A night that had not one check (no internet all night, for example) has no `RESULT` in its log and gets its letter as before.

Tests: `node --import tsx --test tests/report-page.test.ts tests/report.test.ts`
