# For the judges: what we claim, and where to check it

Everything here can be opened or run by you. Nothing needs a key unless it says so. What did not go well is listed too.

## The basics

| You ask for | Where |
| --- | --- |
| A public repository, started during the hackathon | First commit `37d7f98`, 21 December 2026, 19:57 IST. Apache 2.0. |
| Quality gate passing on `main` | [SonarQube Cloud](https://sonarcloud.io/summary/overall?id=Maaadhavq_night-hire&branch=main): the default gate, unchanged, on all TypeScript and shell code |
| 6 hours alone, with a log | [runs/night-20261223-0204](../runs/night-20261223-0204): 02:04:34 to 08:34:41 IST, nobody touched it. [What happened, hour by hour](../runs/night-20261223-0204/README.md) |
| Pull the plug | `npm ci && npx tsx src/cli.ts plug` (one minute, Windows, macOS or Linux; the container is played). `plug --real`: the same with real containers, as in the video (podman). By hand: `plug --by-hand` |
| Video | Linked in the submission form. Under three minutes: Tirion building, the crew at work, the plug pulled twice |
| Other AI tools | Claude Code wrote task files, tests, documentation and an earlier version of the code: [how it was built](how-it-was-built.md) |

## Tirion and SonarQube (25)

| Claim | Check |
| --- | --- |
| Tirion wrote 91% of the product code | `node docs/tirion-prompts/share.mjs` counts the lines with `git blame`, commit by commit. Every task is in [docs/tirion-prompts](tirion-prompts), every session in [docs/tirion-sessions](tirion-sessions), and every commit "Tirion: …" names its session. |
| SonarQube's findings were fixed where you can see it | [README, "What SonarQube caught"](../README.md#what-sonarqube-caught): each row with the finding, the pull request and the commit that fixed it |
| The gate is real | It was red twice on 22 December: on `main` at 18:26 (two test files it read as empty) and on pull request #1 at 20:00 (`npx` in a shell script). Both were green when that pull request was merged at 21:36. On 23 December it was red twice on pull request #5, and green with nothing left open at 19:08. Code reaches `main` only through a pull request with a green gate. No rule is switched off, no file is left out. |
| Tirion's checks stay on at night | `--prompt-permission-mode fail-on-ask`: a session that would need a person's yes stops ([src/worker.ts](../src/worker.ts)) |

## Omega (25)

| Claim | Check |
| --- | --- |
| Clear roles that hand work to each other | Two Omega workflows: a check ([src/workflow.ts](../src/workflow.ts)) and a fix with three loops back to Tirion ([src/fix/flow.ts](../src/fix/flow.ts)) |
| No finished work is repeated after a restart | `npx tsx src/cli.ts proof --night night-20261223-0204`: 3 planned kills, 3 restarts, 2 checks went on at the step that was cut off; 117 checks with 585 steps; finished work that ran again: none. It counts every step in the log; it does not trust what the crew says about itself. |
| The kills are real | `CHAOS` lines in the log: `kill -9` at 04:05:24 and 06:09:55 in the middle of a setup, and at 05:58:19 while it was waiting. The tests do it too: `tests/kill-resume.test.ts`, `tests/plug.test.ts`. |
| The log is what was written that night | Each event carries the hash of the one before (`proof` checks it). A copy went to the branch `evidence/night-20261223-0204` every half hour, and [GitHub noted when each one arrived](https://github.com/Maaadhavq/night-hire/activity?ref=evidence%2Fnight-20261223-0204): ten from 02:37 to 07:28, and the last three together at 08:37, when the internet was back. |
| More of Omega than a loop | Checkpoints with `durability: "sync"`, the tool journal, loop edges, `runAgent` and `modelRouter` for the Mentor, the subagent supervisor around Tirion |

## Both together (20)

| Level | Check |
| --- | --- |
| Good: built with Tirion, runs on Omega | above |
| Better: agents read SonarQube and act on it | First tickets: after a project works, the crew takes one open SonarQube issue there and gives it to Tirion ([src/fix/ticket.ts](../src/fix/ticket.ts)). Findings on its own pull requests go back to Tirion ([src/fix/sonarqube.ts](../src/fix/sonarqube.ts)). A trial before the next run showed a gap: one of the first two changes was no JavaScript any more, and the new hires could not notice. Now a change has to stay code ([src/fix/parses.ts](../src/fix/parses.ts)), and a ticket waits for a model that can work one out. |
| Best: every code change goes to Tirion, and nothing is merged until SonarQube passes | The crew has no other way to change a project: only Tirion's session edits the branch, and the crew commits what it left. It never merges. A fix counts as finished only when the gate is green on that very commit. |

Pull requests from the night, each with the proof in its description: [beacon](https://github.com/Maaadhavq/beacon/pull/1), [employee-management-api](https://github.com/Maaadhavq/employee-management-api/pull/1), [inventory-management-api](https://github.com/Maaadhavq/inventory-management-api/pull/1), [sensor-data-pipeline](https://github.com/Maaadhavq/sensor-data-pipeline/pull/1)

## Would a real team leave it running? (20)

| Claim | Check |
| --- | --- |
| The chore is real | 8 of 15 repositories did not start for a stranger on Python 3.14, and their tests did not say so. Night Hire's own README failed too, twice, and gets a stranger through now: [the three tries](../runs/own-readme) |
| A fix is proven, not believed | Brand-new containers on every version, from the README alone, before the pull request opens. An app has to answer on its port. |
| It refuses to cheat | [src/guard.ts](../src/guard.ts): deleted steps, `\|\| true`, stubbed packages, weakened tests, silenced rules. In this night it had nothing to refuse; [tests/guard.test.ts](../tests/guard.test.ts) shows each kind. |
| It knows whose fault it is | At 07:49 the laptop joined another Wi-Fi and the crew lost its internet. It said "git clone failed" about itself and blamed no project. It kept trying, though; since then it waits. |
| It can't do damage | Pull requests only, on `night-hire/*` branches; a token for these repositories only; containers without root; limits per project and per night |

## What did not go well

- The night ran on code that was mostly by Claude Code. The rules want Tirion as the main tool, so Tirion built the product again later that day: [how it was built](how-it-was-built.md).
- At 07:49 the laptop joined another Wi-Fi and the crew lost its internet. Between 08:06 and 08:34 it tried 31 times to clone a project instead of waiting. It waits now, and says so once (`tests/shift-offline.test.ts`).
- At 02:24 the free models' daily quota was used up. Four broken projects got no pull request that night; the letter lists them.
- The log has one fork: events 645 and 646 were written in the same moment by two programs, and both name the same event before them. `proof` says so. Tirion has built a lock against it (`tests/log-writers.test.ts`).
- The night before, a first try ended after 2 h 26 min, because an app update closed the terminal it ran in. That is why the night runner now starts outside of any app.
