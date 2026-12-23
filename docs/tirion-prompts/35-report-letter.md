Build the morning letter's words: `src/report/story.ts` (what it says about each project and about the night, used by the letter and by the web page) and `src/report/letter.ts` (the letter as Markdown).
Read `src/report/night.ts`, `src/report/words.ts`, `src/report/diary.ts` and `tests/report-letter.test.ts`: the test holds a whole letter, word for word. That is the goal.

The letter is written by the new hire, to the team, after a night of first days at work. It is short, useful and honest.

## `src/report/story.ts` exports

- `count(night, state): Project[]`: the projects in that state.
- `answer(night)`: "2 yes · 2 fixed tonight · 1 need you", and " · 1 waiting for Tirion" after it when there are any.
- `opening(night)`: "last night I had 9 first days at work, in 6 projects of yours. Each one on an empty machine, with nothing but the README."
- `gateWords(gate?)`: "SonarQube passed" (OK), "SonarQube failed" (ERROR), "SonarQube had nothing to check" (NONE), "SonarQube is still looking" (PENDING), else "SonarQube has not answered yet".
- `ready(project): { repo, number, url, what, proof }[]`: one entry per pull request of its failed checks.
  - `what`: the fix's title (else the check's summary, else its cause) without "Night Hire: " and without a full stop at the end. An old title may be cut in the middle of `` `code` ``: when it has
    an odd number of backticks, drop the last one. The same change named twice (parts between ", ") appears once.
  - `proof`: "new hires got through on Python 3.12, 3.13, 3.14; SonarQube passed" (from `provenOn`; without it only the gate).
- `problems(project): string[]`: one text per distinct problem (cause and summary) of the failed checks that are not fixed:
  - Why, with the versions in brackets and a full stop: the summary, but in the letter's own words for `needs-secret` ("The app needs a key, and the README doesn't say how to get one or run without it"), `network` ("The network was too slow for
    this one, not your fault") and `crew-error` ("The check itself failed"). For `unknown` with a Mentor note (`cause: <words>; fix: …`): "Setup failed; the Mentor's guess: <words>".
  - Then what is next. A waiting one: "Tirion takes it as soon as it has free quota again." (status `waiting`) or "I try again tonight.". Otherwise by the fix's reason: "none of the 1 tries…": "Tirion's one try did not get a new hire through, so
    this one is yours."; "none of the 4 tries…": "None of Tirion's 4 tries got a new hire through, so this one is yours."; "cheat guard": "Tirion's fix would only have hidden the problem, so the guard refused it."; "Tirion made no change":
    "Tirion found no safe change, so this one is yours."; any other reason: "Tirion's fix is not ready: <reason>.". Without a fix, by the cause: `needs-secret`: "Say in the README which key it needs, where to get one, and how to try the app without
    it."; `needs-database`: "Say in the README which database it needs and how to create it."; `too-slow`: "See which step takes so long."; `port-never-opened`: "Check the run command in the README."; else nothing.
  - No failed check at all (a README without commands): "The README gives no commands to run, so I could not check it."
- `wentWrong(night): string[]`, most important first; leave out what did not happen:
  1. kills: "The crew was killed on purpose 2 times (`kill -9` at 03:22 and 04:50). It came back 2 times and went on with 1 unfinished piece of work at the step that was cut off."; without kills but with restarts: "The crew stopped and came back 1 time."
  2. FIX events that begin "Tirion gets another try": "Tirion was not right the first time: 1 change went back with what the next new hire hit."
  3. GUARD events that begin "rejected": "The guard refused 1 change from Tirion."
  4. GATE events with "new issue" or "ERROR": "SonarQube found problems in 1 version of the pull requests."
  5. the first FIX event with "free quota for today is used up": "Tirion's free models ran out of quota from 02:20 on.", or "… on, so some fixes are still waiting." when a check's fix has the status `waiting`
  6. WAIT events: "no internet…" is when the connection went, the next "the internet is back…" when it returned: "The internet was gone from 02:30 to 02:50. I waited for it, because no project can be set up without it.", or "… from 02:30 until the end. I waited …"
  7. ERROR events. Those whose first 30 characters are the same are one line: "08:06 to 08:34, 31 times in 15 projects: <the first one's message>" (without "in … projects" when none names a project). One alone: "05:20 chat: git clone failed: timeout"
     (no name when `repo` is null). A message that is `unreachable` (from `diary.ts`)
     becomes "I could not reach GitHub. That is my side, not yours."; any other one longer than 160 characters is cut there, with "…" after it. Eight lines at most, then "And 4 more errors, all in the night log.", which counts all errors that have no line.
  Nothing at all: "Nothing. I checked twice, because that is what a new hire does."
- `postscript(night): string | null`: one change that the pull requests of two or more projects share (a part of `what` that begins with raise, add or change; the most shared one): "P.S. 2 of these pull requests share one line: raise pydantic from
  2.10.4 to 2.12.0. If you start projects by copying an old one, fix that line there first."

## `src/report/letter.ts`

`letter(night): string`, exactly in the form of the test: the line in italics, the greeting, the opening, the answer in bold, then the sections with their numbers, each only when it has something to say (What went wrong and The night in numbers are always there), the
goodbye, the postscript. "The night, hour by hour" is the diary, one list item per entry. Secrets come first in "Needs you", which is numbered; the number in its title counts lines, not projects.

Tests: `node --import tsx --test tests/report-letter.test.ts tests/report-night.test.ts`
