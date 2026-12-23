Build `src/fix/pull-request.ts` again. A review took the first version out: it was green, but it had the examples of the test built in. It recognised the test's own repository, always wrote `python:3.14-slim`,
`pip install -r requirements.txt` and "1 round", and named the night in place of the Tirion session. At night it would have written to the wrong repository.

Every fact comes from the job:

- the repository is `<state.owner>/<state.failure.repo>`; the container is `shortName(state.failure.image)`
- the step that stopped is `state.failure.failedStep` (a text like "2"); its command comes from `planAt(job, state.baseSha).plan.steps`, the one whose `n` is that number
- the session is `loadRecord(state.fp)?.sessionId`; the rounds are counted in `state.redos`; "1 round", "2 rounds"

Write small functions: the title, the description (a list of paragraphs, empty ones filtered out, joined with an empty line), the open pull request, and `openPullRequest` itself, which only joins them. No code for a single test, no empty `if`.

`openPullRequest(job): Answer`:

1. The title: `Night Hire: <describeChange(wholeDiff(job))>`; for a ticket `Night Hire: <SonarQube's message without its last full stop> (<file>)`. At most 120 characters.
2. A dry run (`NIGHT_HIRE_DRY_RUN` is "1"): log `FIX`, `dry run: fix <fp> passed the cheat guard and a fresh new hire; not pushing, no PR`, save the record with status `dry-run-verified`, `check: CHECK`, `provenOn`,
   `verifyMs`, `title` and `proofs` (from `state.proven`), answer `stop`.
3. `git push -q origin <branch>`. Throw `push failed` when git fails: the workflow then stays at this step and tries again later.
4. Is it open already? `gh pr list --repo <owner>/<repo> --head <branch> --state open --json number,url` prints a JSON list (text that is not JSON means none).
   - Yes: `gh pr edit <n> --repo … --title … --body …`.
   - No: `gh pr create --repo … --head <branch> --base <defaultBranch> --title … --body …`. Take the address (`https://github.com/<owner>/<repo>/pull/<n>`) and the number from its output; without one throw
     `could not open the PR: <the last 200 characters of the output>`.
   Run `GH` through `job.ops.sh`, in the clone.
5. `state.pr = { number, url }`, `saveState(state)`; `recordPullRequest(job, pr, title)`.
6. Log `PR`: `opened <url> for <fp>: <title without "Night Hire: ">`, or `updated <url> for <fp>: … (proven again; the description says how)`, with `{ pr, commit: headSha(job) }` as data. Answer `go`.

The description is written for a developer who has two minutes. Paragraphs with an empty line between them, empty ones left out:

- **What a new hire hit:** following the README in a clean `python:3.14-slim` container, setup stopped at step 1 (`pip install -r requirements.txt`). <summary, else cause>
  The command is that step of the plan at `baseSha`. For the cause `no-setup-steps`: "there was nothing to follow" in place of "setup stopped …".
  For a ticket instead: **First ticket:** SonarQube reports in `app/jobs.py`, line 42: <message> (`<rule>`, <severity in lower case>)
- **What changed** (by the Tirion coding agent, session `<sessionId of the record>`):
- a code block with `git diff --stat <baseSha>..HEAD`
- **How it was proven:** brand-new new hires followed the README on this branch, each in a fresh container:
- the proof lines
- when SonarQube sent this fix back (`redos` by "sonarqube"): "SonarQube reported problems in an earlier version of this pull request; Tirion repaired them (1 round) and the new hires went through again."
- for a ticket: the new hires show that the project still sets up and starts; whether the changed lines do what you want is yours to judge
- A cheat guard checked that no setup step was deleted, no failure was hidden, no package was stubbed and no test was touched.
- Opened by Night Hire during the WeMakeDevs Night Shift hackathon. It never merges: please review.

Tests: `node --import tsx --test tests/fix-pull-request.test.ts`
