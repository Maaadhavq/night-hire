# Night Hire

Every night a "new hire" agent tries to set up each of my repos using only its README, in a brand-new container, the
way a stranger would. When it gets stuck, the crew works out why, Tirion fixes it on a branch, a second brand-new new
hire must succeed with the fix, and only then does a pull request open. The crew never merges anything. In the morning
I get one short report: which repos a stranger can run today, which ones were fixed overnight, and which need me.

Built for the WeMakeDevs Night Shift hackathon (17 to 23 Dec 2026).

## The chore

"Works on my machine" rots quietly: a pinned package stops building on a new Python, a README skips a step, a command
only works on Windows. Nobody notices until a teammate, a recruiter or a reviewer tries to run the project. Night Hire
checks 15 of my repos every night on Python 3.12, 3.13 and 3.14 (or Node 22), with nothing but the README to go on.

## The crew

| Agent | What it does | Where |
| --- | --- | --- |
| Shift Lead | Runs the night: every repo on every version once, then keeps watch. Re-checks a repo when its default branch gets a new commit, or after 2 hours (base images and package indexes change overnight). Writes a heartbeat line while it waits. | `src/shift.ts` |
| New Hire | Clones the repo fresh, reads the README, turns its setup steps into a script and runs it in a fresh rootless podman container. Windows commands are translated; usage examples, Docker steps and deployment sections are recorded, not run. If the README asks for PostgreSQL, a real, empty one starts next to the container. A server passes only when it answers on a port. | Omega workflow `src/workflow.ts`; tools `src/tools.ts`, `src/readme.ts`, `src/podman.ts` |
| Mentor | Says why setup failed, in plain words, from the errors in the whole output: a rule table first, an Omega agent (Gemma 4, falling back to a local model) only when no rule matches. | `src/diagnose.ts`, `src/models.ts` |
| Fixer | Gives a confident diagnosis to Tirion on a branch `night-hire/<repo>/<fingerprint>`, with the errors and facts it can't look up itself, because it has no network: which release has a ready-made build for that Python, which package an import or a system library comes from. Tirion runs under Omega's subagent supervisor with its approval checks on (`fail-on-ask`). If the next new hire gets further, the change is kept and Tirion fixes the next problem; two tries without progress end it. | `src/fixer.ts`, `src/worker.ts`, `src/facts.ts`, `src/pypi.ts` |
| Gatekeeper | A cheat guard rejects fixes that delete documented steps, hide failures (`\|\| true`, `--force`), stub packages or touch tests, and sends back careless ones (a loosened pin, a rewritten comment). Brand-new new hires must pass on the fixed branch: on the version that failed, and no worse than before on the others. Then the PR opens and SonarQube's quality gate on it is read; a failing gate gets a comment. | `src/guard.ts`, `src/fixer.ts` |
| Reporter | Morning report in plain words (Markdown and one HTML page), posted as a GitHub issue at the end of the night. | `src/report.ts` |

## Pull the plug

Kill it at any moment (`kill -9`, power cut, WSL restart) and start it again: it carries on.

- The night keeps its id, its log and its round (`~/.night-hire/shift.json`, `round.json`).
- Each New Hire check is an Omega workflow saved after every step (`onCheckpoint`, durability `sync`), with Omega's
  tool journal. A killed check resumes at the step that had not finished; finished checks are never redone. Every tool
  is marked idempotent in its Omega annotations, so a step that a `kill -9` cut off mid-way is run again on resume
  instead of being refused as "indeterminate" (`tests/kill-resume.test.ts` proves it with a real SIGKILL).
- Fixes are safe to repeat: one PR per failure fingerprint, the branch is reused if it was already pushed, and a
  commit trailer (`Night-Hire-Task:`) tells a resumed run that Tirion already did its part.
- Containers left behind by a killed run are removed at start-up (only its own: they carry a label for the work
  folder); a lock stops two shifts running at once.
- `bin/night-run.sh` starts the night runner detached (a closed terminal or a restarted session doesn't stop it) and
  follows the log; its header says how to keep a night safe from an app that updates itself. The night runner (`bin/night-shift.sh`) restarts the shift after any crash, and can pull the plug itself:
  `--chaos 3` kills the whole shift with `kill -9` three times at random moments while it is mid-work, and logs each
  one (`CHAOS`; then the crew logs `RESTART` and `RESUME`).
- Every event also goes to `events.jsonl`, hash-chained: each line carries the SHA-256 of the line before, and
  `npx tsx src/cli.ts verify` checks the chain. The runner pushes the night's folder to the branch
  `evidence/<night>` every 30 minutes, so the timestamps can be checked against GitHub's.

## Run it

Needs Linux or WSL 2, Node 22.18+, rootless podman, bubblewrap and the Tirion CLI.

```bash
npm ci
npx tsx src/cli.ts replay          # no keys, no containers, under a minute: a check is killed mid-way, then resumed
npm test                           # 84 tests, no keys or network needed (one kills a real process with SIGKILL)
bin/night-run.sh 6.5 --chaos 3     # the real night, detached: 6.5 hours, three planned kills, fix mode
bin/night-run.sh 1 --mode check    # check only: no fixes, no pull requests
npx tsx src/cli.ts report          # the morning report for the current night
npx tsx src/cli.ts verify          # check the night log's hash chain
```

Keys live in `~/.config/night-hire/secrets.env` (`GEMINI_API_KEY`, `GITHUB_TOKEN`; `SONAR_TOKEN` only for private
SonarQube projects), never in the repo or the logs. The GitHub token is fine-grained: only the target repos, only contents, issues and pull requests.

## Models (free)

- Tirion's fixes: Gemini 3.5 Flash Lite, then 3.1 Flash Lite, then 3 Flash, all on the free tier. A model whose daily quota
  is used up, or that is overloaded, rests while the next one takes over. At most 18 Tirion sessions a night.
- The Mentor: Gemma 4 31B on the free tier, falling back to qwen3 8B on a local Ollama through Omega's `modelRouter`.
- Most of the crew is plain code: a model is asked only when the rules don't know the answer.

## Rules the crew keeps

- Pull requests only, on `night-hire/*` branches. Never merges, never pushes to a default branch.
- One check at a time; a repo is re-checked only after a new commit or 2 hours; PyPI lookups are paced and cached.
- At most 3 fixes per repo and 5 Tirion sessions per fix a night; anything unclear goes to "needs you" instead of a guess.
- A pull request proven with an older, weaker check is proven again; if it doesn't hold up, it gets a comment saying so.
- Secrets and paid services are never faked: the report says what a person must provide. PostgreSQL is the one thing
  the crew sets up itself, empty, because the README tells a newcomer to do exactly that.
- Package downloads are cached between checks (the pip, uv and npm caches only), so re-checks don't download the same
  files all night; the container and the clone are brand new every time.
- A network hiccup is retried after 20 minutes. Build tools may not download a Rust compiler mid-check
  (`MATURIN_NO_INSTALL_RUST=1`), so a missing ready-made build fails in seconds with pip's own error.

## Built with

- **Tirion** (Sonar), the main build tool. Tirion wrote the foundation (hash-chained log, atomic state, shift lock),
  the container runner and README reader, the Mentor's rules and model routing, the morning report, the cheat guard
  and the supervised Tirion worker, and the first drafts of the night runner and replay. Its build plan is in
  `docs/tirion-plan.md` and its build logs in `docs/tirion-sessions/`. During the night it writes every fix the
  crew proposes.
- **Omega** (Future AGI) runs the agents: workflows with checkpoints and resume, the tool journal, `runAgent` for the
  Mentor, `modelRouter`, and the subagent supervisor that runs Tirion.
- **SonarQube Cloud** gates this repo's main branch and reads the gate on every pull request the crew opens.
- **Claude Code** (Anthropic) did the research, planning, Tirion prompts and reviews. It also wrote code directly,
  mostly after Tirion's free-tier model ran out of tokens per minute: the core Omega workflow, check runner and
  Shift Lead (`src/tools.ts`, `src/workflow.ts`, `src/runner.ts`, `src/shift.ts`, `src/cli.ts`), fix mode and the
  PyPI lookup (`src/fixer.ts`, `src/pypi.ts`), the final night runner and replay (`bin/night-shift.sh`,
  `src/replay.ts`), the rewrite of the README reader, the rule table and the fix loop after the first nights showed
  what they got wrong (`src/readme.ts`, `src/diagnose.ts`, `src/facts.ts`), the PostgreSQL next to the container
  (`src/podman.ts`), fixes for SonarQube's findings, and the tests for these.
  Each commit message says who wrote it.
- **Gemini** and **Ollama** provide the models above.

## Limits

- Docker and Docker Compose steps are recorded, not run (no Docker inside the containers).
- PostgreSQL is the only database it can provide. A repo that needs another one, a secret or a local model gets as far as it can without it.
- It runs a project's tests only when the README tells a newcomer to.
- A repo with parts in two languages is checked in one: the other part's steps are recorded, not run.

## Licence

Apache 2.0.
