A review of the letter's paragraph "What went wrong", `wentWrong` in `src/report/story.ts`, found three mistakes. The letter promises to be honest, so its numbers have to be the real ones. The test shows them now.

1. The kills line. How often the crew came back is `night.restarts`, not the number of kills. How much work went on is `night.resumed.length`. It is one of these three:
   - "The crew was killed on purpose 2 times (`kill -9` at 03:22 and 04:50). It came back 1 time and went on with 1 unfinished piece of work at the step that was cut off."
   - nothing was resumed: "… It came back 1 time."
   - `restarts` is 0: "… It did not come back."
2. The line about Tirion's other tries: a change goes back for three reasons (a new hire hit something, the guard refused it, SonarQube found something). So it says: "Tirion was not right the first time: 3 changes went back to it with what was still wrong."
3. The clock in Indian time is worked out again in six places. Use `clock(ms)` from `./words.js` everywhere: `clock(Date.parse(event.ts))`. Take out the code this replaces, and `resumedSteps`, `unfinishedCount`, `pieces` and `pieceWord` too.

Everything else in this file is right. Begin with the import, then go through `wentWrong` from top to bottom.

Tests: `node --import tsx --test tests/report-letter.test.ts tests/report-page.test.ts`
