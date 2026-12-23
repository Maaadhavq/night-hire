# Night Hire

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=Maaadhavq_night-hire&metric=alert_status)](https://sonarcloud.io/summary/overall?id=Maaadhavq_night-hire&branch=main)

**Could a stranger start your project today?** Every night a brand-new "new hire" opens each of your repositories and
follows its README in an empty container, step by step, like a person on their first day. When it gets stuck, the crew
finds out why, **Tirion** fixes the project on a branch, more brand-new new hires prove the fix, and **SonarQube** has the
last word on the pull request. **Omega** keeps the crew going when somebody pulls the plug. In the morning there is one letter.

![The letter of 23 December: what a stranger can run today, what was fixed overnight, what needs a person](docs/morning-letter.png)

*The top of the letter for 23 December, written from that night's log by today's version: [the whole letter](docs/morning-letter.md).
The one the crew left that morning was [harder to read](runs/night-20261223-0204/morning-report.md).*

Built for the WeMakeDevs Night Shift hackathon, 17 to 23 December 2026. Judges: [docs/SCORECARD.md](docs/SCORECARD.md) lists
every claim with the place where you can check it.

## Pull the plug yourself (one minute, no keys)

```bash
npm ci
npx tsx src/cli.ts plug
```

A small night starts: three example projects, two Python versions. It is killed with a real `kill -9` in the middle of a
setup, twice, and started again. At the end it reads its own log and tells you whether anything that was finished ran a
second time:

```
19:07:22  STEP    tidy-notes   1/5 clone: local
19:07:22  STEP    tidy-notes   2/5 read: README.md (187 chars)
19:07:22  STEP    tidy-notes   3/5 plan: 2 steps

>>> kill -9 679508   The crew is gone, in the middle of a setup. Starting it again...

19:07:25  RESTART               picked up night-20261223-1907: 3 repos, mode check, ends 20:07 IST
19:07:25  RESUME  tidy-notes    continued night-20261223-1907-tidy-notes-3.14 after "plan"; skipped 3 finished step(s): clone, read, plan
19:07:28  STEP    tidy-notes   4/5 attempt on python:3.14-slim: passed in 3 s
19:07:28  STEP    tidy-notes   5/5 diagnose: nothing to diagnose, setup passed
[…]

The proof, read from the night's log:
2 planned kills, 2 restarts, 2 checks went on at the step that was cut off.
6 checks with 30 steps. Finished work that ran again: none.
The log is complete: each of its 44 events carries the hash of the one before.
```

To do the killing yourself, run `npx tsx src/cli.ts plug --by-hand`, kill it however you like (`kill -9`, close the window,
switch off the machine), and type the same command again. Only the container is played here, so that it runs anywhere with
Node; `--real` uses real containers (podman).

## Why READMEs

Tests and code quality are checked on every push. The README is not. A pinned package stops building on a new Python, a
step was never written down, a command only works on Windows, and nobody on the team notices, because everybody's machine
is already set up. The first to find out is the new colleague, on day one.

Of the 15 repositories the crew looks after, **8 did not start for a stranger** on the newest Python when it first
came by. Their tests did not say so, and neither did SonarQube: it reads the code, not the first ten minutes.

This page was no better. When the New Hire tried Night Hire itself, `npm test` failed on the empty machine: it needs Git and Python, and
nobody had written that down. Now it gets through, in two minutes: [all three tries](runs/own-readme).

## The crew

Each role is an Omega step or agent that hands its result to the next.

| Who | What it does | Hands over |
| --- | --- | --- |
| **Shift Lead** | Goes through the projects, newest Python first. Then keeps watch: a new commit, or two hours, and a project is checked again. Without internet it waits. | a project and a Python version |
| **New Hire** | Reads the README like a person: translates Windows commands, skips deployment and usage examples, starts the app, and waits until it answers on a port. If the README asks for PostgreSQL, a real, empty one is there. | what happened, step by step |
| **Mentor** | Says in one line why it failed and who can fix it. A table of rules first; an Omega agent only when no rule fits. | a cause |
| **Fixer** | Gives the cause to Tirion, with facts Tirion can't look up without a network ("pydantic 2.12.0 is the oldest release whose pydantic-core has a ready-made build for Python 3.14"). | a branch |
| **Gatekeeper** | Refuses fixes that cheat: deleted steps, `\|\| true`, stubbed packages, weakened tests, silenced SonarQube rules, or a file that is no longer code. Then brand-new new hires follow the README on that branch, on every Python version. Then the pull request opens, and SonarQube's findings go back to Tirion until the gate is green. | a proven pull request |
| **Reporter** | Writes the morning letter: what works, what was fixed, what needs you, what went wrong. | one page to read |

A new hire who got a project running gets a **first ticket**: one small, real problem that SonarQube already reports there.
It goes the same way: Tirion, guard, new hires, SonarQube.

```mermaid
flowchart LR
  hire["New Hire<br/>follows the README"] -->|fails| mentor["Mentor<br/>says why"] --> tirion["Fixer<br/>Tirion"]
  hire -->|passes| ticket["First<br/>ticket"] --> tirion
  tirion --> guard["Guard<br/>no cheating"] --> proof["New new hires<br/>try it again"] --> sonar["Pull request<br/>SonarQube"] -->|green| you["You<br/>merge"]
  guard --> tirion
  proof -->|still fails| tirion
  sonar -->|issues| tirion
  you ~~~ a[" "] ~~~ b[" "] ~~~ c[" "]
  classDef room fill:none,stroke:none
  class a,b,c room
```

## What survives a `kill -9`

A check and a fix are each an Omega workflow. After every step Omega's checkpoint is on disk, and tool calls that finished
are replayed from its journal, never made again. The night itself (its id, its round, its log) is on disk too. So a restart goes on
at the step that was cut off (from the night's log, shortened):

```
04:05:24  CHAOS    planned kill -9 #1 (process group 28802; last step before the kill: plan: 3 steps)
04:05:26  RESTART  shift process ended (exit 137); supervisor restarts it in 10 s
04:05:38  RESUME   employee-management-api: continued … after "plan"; skipped 3 finished step(s): clone, read, plan
```

- The night log is a chain: each event carries the hash of the one before. `npx tsx src/cli.ts proof --night <id>` checks the
  chain and counts every step of every check. During the night the log was also pushed to a branch every half hour, so its times can be compared with
  GitHub's.
- A kill in the few milliseconds between finishing a step and saving it makes that one step run again. The proof would say so.
- One pull request per problem, whatever happens: the branch, the commit and the pull request are looked up before they are made.

## Would you leave it running?

- It only ever opens pull requests on `night-hire/*` branches. It never merges and never pushes to a default branch.
- Every fix is by Tirion, with Tirion's approval checks on. Every fix is proven from scratch, on all versions, before you see it.
- At most 3 fixes per project and 18 Tirion sessions a night. Two tries without progress, and it is yours.
- Secrets are never faked, printed or stored: the letter says what a person has to provide.
- Projects run in rootless containers that are thrown away. Only pip's, uv's and npm's download caches are kept, so nobody's servers are asked twice.
- If something goes wrong on the crew's side (no internet, no free model, a container that doesn't start), the crew says so and doesn't blame your project.
- It costs nothing to run: free models, and most of the crew is plain code that never asks a model.

## Run it on your projects

Linux or WSL 2 with Node 22.18 or newer, [Tirion](https://github.com/tirioncode/tirion), and four packages (here for Debian and Ubuntu):

```bash
sudo apt-get install -y git python3 podman bubblewrap
npm ci
npm test                             # 333 tests, no keys needed
```

Write your projects into `config/targets.json`. Then:

```bash
bin/night-run.sh 6.5 --chaos 3       # a whole night, with three planned kills; it goes on when the terminal closes
```

In the morning `npx tsx src/cli.ts report` writes the letter, and `npx tsx src/cli.ts proof` counts whether anything ran twice.
The log of our own night is in this repository, so you can count that one right now:

```bash
npx tsx src/cli.ts proof --night night-20261223-0204
```

Keys live in `~/.config/night-hire/secrets.env`, never in the repository or the log: `GEMINI_API_KEY`, and a fine-grained
`GITHUB_TOKEN` for these projects only (contents, issues, pull requests). SonarQube needs none for public projects.

Models, all free: at night Tirion works with Gemini 3.5 Flash Lite, 3.1 Flash Lite and 3 Flash, then with Gemma 4, and if you like with a model on your own machine; a model whose daily quota is used up rests. The Mentor asks Gemma 4,
or qwen3 on this machine when there is no internet for it (Omega's `modelRouter`).

## How it was built

**Tirion writes the product code. SonarQube reads every pull request. Claude Code writes the task files, the tests and this
documentation, and reviews.** Every task, the session that answered it and the commit it became are in this repository:
[docs/how-it-was-built.md](docs/how-it-was-built.md) has the whole story, with the measured share: **91%**.

It was not like that from the beginning, and we say so: Tirion planned the crew and wrote its first version, then Claude Code
rewrote large parts by hand. The six and a half hours in `runs/night-20261223-0204` ran on that version. On the last day Tirion
built the product again from task files and tests, part by part, and SonarQube's findings went back to Tirion. The rebuilt crew
started a run of its own at 19:27 that evening, two and a half hours with two planned kills: [its log](https://github.com/Maaadhavq/night-hire/tree/evidence/night-20261223-1927).

### What SonarQube caught

| What SonarQube found | Where | What became of it |
| --- | --- | --- |
| Two test files that it read as empty (a blocker). `main` was red on 22 Dec, 18:26 | `tests/diagnose.test.ts`, `tests/models.test.ts` | Real tests in [50d955b](https://github.com/Maaadhavq/night-hire/commit/50d955b); `main` green again with [pull request #1](https://github.com/Maaadhavq/night-hire/pull/1) |
| `npx` in a shell script can download a package and run its scripts. Pull request #1 was red | `bin/night-shift.sh` | The night runner starts the installed program directly, [2e78f42](https://github.com/Maaadhavq/night-hire/commit/2e78f42) |
| `git` was looked up through `PATH`, so another program could take its place | `src/tools.ts`, twice | Fixed paths in `src/bins.ts`, [50d955b](https://github.com/Maaadhavq/night-hire/commit/50d955b) |
| `[` instead of `[[` in shell tests, 25 times | `bin/` | [2e78f42](https://github.com/Maaadhavq/night-hire/commit/2e78f42) |
| A promise that nobody waited for, in the new command line: a bug, and the gate of pull request #5 was red | `src/cli.ts` | Tirion, [0538489](https://github.com/Maaadhavq/night-hire/commit/0538489). The review saw that this first repair lost the exit code after an unexpected error; Tirion corrected that too, [7097928](https://github.com/Maaadhavq/night-hire/commit/7097928) |
| 30 text patterns that get slow on long lines, and `isNaN` three times | 12 files in `src/` | Tirion, one correction per session: [tasks S2 to S8](docs/tirion-prompts), `sonarqube-2.md` to `sonarqube-8.md` |
| A build script that trusted its arguments, `git` looked up through `PATH`, a lock file in a shared folder: 7 findings, and the gate was red | `docs/tirion-prompts/`, `tests/helpers/` | These files are Claude Code's, and so is the repair, [de92df5](https://github.com/Maaadhavq/night-hire/commit/de92df5) |
| An example project that read any path it was given, and one with Flask but without CSRF protection. The gate was red again | `examples/plug/` | Also Claude Code's, [17e2992](https://github.com/Maaadhavq/night-hire/commit/17e2992) |

## Limits

- Docker and Compose steps in a README are noted, not run. PostgreSQL is the only database the crew can provide.
- A project's tests run only when its README tells a newcomer to run them.
- A repository with parts in two languages is checked in one of them; the other part's steps are noted.
- Python 3.12 to 3.14 and Node 22, on Linux. A README for macOS only is not something it can judge.

## Licence

[Apache 2.0](LICENSE)
