A review of the guard step, `src/fix/gatekeeper.ts`, found three mistakes. The test shows them now.

1. The README is not always called `README.md`. Read it with `readmeAt(job, rev)` from `./job.js`, which knows the other names. Today a fix could delete a setup step from a `Readme.md` and nobody would notice.
2. The last feedback names the machine with the words of `machine(job.state.failure.image)` from `./task.js` ("a clean Debian machine with Python 3.14 and pip, and no Node"). Today it says literally "machine(python:3.14-slim)".
3. `fileAt` and `planAt` take "HEAD" as a revision, so `headSha` isn't needed here.

Small edits only: everything else in this file is right.

Tests: `node --import tsx --test tests/fix-gatekeeper.test.ts`
