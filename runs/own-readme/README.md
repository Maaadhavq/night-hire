# Night Hire follows its own README

On 23 December the New Hire got Night Hire itself: an empty `node:22-slim` container, and nothing but [the README](../../README.md).

| Try | What happened |
| --- | --- |
| [19:40](1-npm-test-fails.log) | The plug test went through. `npm test` failed: it needs Git and Python, and the README didn't say so. |
| [19:42](2-npm-test-passes-report-does-not.log) | With that line added, all tests passed. Then `report` stopped with "There is no night yet": the README told a newcomer to run it before there was one. |
| [19:49](3-passed.log) | Passed in 120 seconds: install, plug test, all tests, and the proof of our own night. |

The third version also has a correction that we only found on the way. On a fresh clone `report --night night-20261223-0204` wrote a letter about
"0 first days" over the real one, because what the checks found stays on the computer that ran the night. Now it says so and leaves the letter alone
([task 60](../../docs/tirion-prompts/60-another-computer.md)).

The first log says "step 1" where it was the test step: our own tests print the same step marks that the crew looks for. In any other project the number is right.
