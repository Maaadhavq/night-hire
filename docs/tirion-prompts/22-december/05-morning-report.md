Build the morning report for Night Hire (`src/report.ts`, `tests/report.test.ts`). Do not add dependencies, do not run
npm (it needs the network here); test with `node --import tsx --test tests/report.test.ts` and `npx tsc -p . --noEmit`.
Do not write outside this folder. Use only Node built-ins. Do not change other source files.

Inputs (read only, all optional so the report works mid-night):
- `runs/<nightId>/events.jsonl`: one JSON object per line: `{seq, ts, kind, repo, step, msg, data, prev}`. Kinds include
  `START`, `END`, `STEP`, `RESULT`, `RESUME`, `REPAIR`, `ERROR`, `MODEL`, `CHAOS`, `PR`, `ROLLBACK`.
- `<workDir>/results/*.json`: one file per run: `{runId, repo, image, status: "pass" | "fail" | "error",
  failedStep, cause, fixKind: "doc" | "code" | "needs-you" | "infra", fingerprint, durationMs, findings: [{kind, detail}],
  pr?: {url, number}, fixedBy?: "tirion"}`.

`buildMorningReport({ nightId, runsDir, workDir })` returns `{ markdown, html, numbers }` and writes
`runs/<nightId>/morning-report.md` and `runs/<nightId>/morning-report.html`.

Write it for a person reading it on a phone at 7 AM, in plain words, short sentences, no jargon, no rule ids. Shape:

```
Night Hire · Tue 22 Dec, 07:00 IST · worked 23:12 to 05:47 (6 h 35 min), untouched
Last night a new hire tried to set up 16 of your repos using only their READMEs.

Can a stranger run it today?   9 yes · 3 fixed tonight · 4 need you

Needs you (4)
1. openpath: needs an API key, and the README doesn't say how to get one or skip it.
...
Fixed tonight (3 pull requests; each passed a second new hire in a fresh machine and SonarQube)
- beacon: pydantic 2.10 has no build for Python 3.14. Raised the pin. PR 12
...
Works for a stranger (9)
- job-finder (Python 3.12, 3.13, 3.14) ...
What went wrong
- 03:12 the process was killed (planned test); 03:13 it picked up at step 4 of 7 on sales-etl-pipeline; nothing was redone.
- ...
Numbers: 48 setup attempts · slowest setup: PAD, 11 min · model calls: 212 · cost: $0
```

Rules:
- A repo counts as "yes" only if every Python version tried passed; "fixed tonight" only with a `pr`; otherwise "needs you"
  with one sentence from `cause` turned into plain words (map each cause to a sentence: `no-wheel-for-python` -> "an old
  package pin has no build for Python X; the README doesn't say which Python to use", `no-setup-steps` -> "the README has no
  setup steps", `needs-secret` -> "needs an API key and the README doesn't say how to get one or skip it",
  `windows-only` -> "the setup steps only work on Windows", `missing-system-library`, `command-not-found`,
  `port-never-opened`, `network` (say it was a network hiccup, not the repo's fault), `unknown`).
- "What went wrong" lists every `ERROR`, `RESUME`, `REPAIR`, `CHAOS` and `ROLLBACK` event with its IST time, and says so
  plainly when there were none.
- Every number in the report is computed from the inputs; never invent one. Worked time = first `START` to last `END` (or
  the latest event if there is no `END`, and then say "still running").
- The HTML is one self-contained page (inline CSS, no scripts, readable on a phone, dark text on light background) with
  the same content; escape all text.

Tests: build a small fake night (temp folders, 3 results: one pass on all Python versions, one fail with
`no-wheel-for-python`, one with a `pr`; events including a `RESUME` and an `ERROR`) and check the counts line
("1 yes · 1 fixed tonight · 1 need you"), that the resume appears under "What went wrong", that worked time is right, and
that HTML special characters in a repo name are escaped.
