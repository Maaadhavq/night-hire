Build `src/fix/task.ts`: everything Tirion is told when it fixes a project at night. It only makes text. Read `src/fix/types.ts`, and in
`src/tools.ts` only `langOf`.

Exports:

- `ADVICE: Record<string, string>`: one short piece of advice per cause the Mentor names. Write each as two or three plain sentences to a careful colleague:
  - `no-wheel-for-python`: a pinned package has no ready-made build (wheel) for this Python version, so pip tries to compile it. Raise that pin, and only
    the pins that must move with it, to the oldest release that supports this version (requirements*.txt, pyproject.toml, setup.py).
  - `module-not-found`: the code imports a module that no dependency file lists. Add its package there, in that file's own style.
  - `command-not-found`: say in the README, before the step that needs it, how to install or create it on Linux and macOS. A Windows-only command
    (`py`, `venv\Scripts\activate`) stays, with the Linux and macOS form next to it.
  - `missing-system-library`: add the command that installs it (Debian or Ubuntu: `sudo apt-get install -y ...`) to the README, before the step that needs it.
  - `tests-fail`: the project installs, but its own test command fails on a clean machine, usually because a package without an upper limit moved to a new
    major version. Give it a limit (`name>=2.0,<3`). Do not change code or tests.
  - `no-setup-steps`: find out from the project's files how it is installed and started, then add a short Setup section to README.md (create the file if there
    is none) with those commands in one fenced bash block, up to the command that starts it. At most one sentence about the project, and nothing that is not in the files.
  - `port-never-opened`: the app never started listening. Make the README's run command work for a fresh clone; document any setting it needs, with a safe local default.
- `shortName(image)`: the part after the last `/` (`python:3.14-slim`).
- `pythonOf(image)`: `"3.14"` for a python image, undefined for others.
- `machine(image)`: "a clean Debian machine with Python 3.14 and pip, and no Node", or "a clean Debian machine with Node 22 and npm, and no Python".
- `fixTask(owner, r: CheckResult, errTail, feedback, facts: string[] = [])`: Tirion's task for a failed setup. Paragraphs, separated by one empty line; empty ones are left out:
  1. Fix the repository owner/repo so a newcomer can set it up by following its README on a clean Linux machine.
  2. A brand-new new hire followed the README on `machine(r.image)` and got stuck at setup step N. For `no-setup-steps`: "and found no commands to follow".
  3. `Diagnosis: <cause>. <summary>`
  4. the advice for the cause, or "Make the README's setup steps work as written."
  5. the Mentor's note (`r.mentor`), if there is one
  6. the facts: "Facts, checked just now: a; b. Use them."
  7. "The end of the error output:" and `errTail`
  8. `feedback`
  9. the rules: make the smallest change that fixes it and nothing more (do not raise other pins); exact pins stay exact (`==`); never drop or rewrite a comment;
     never write a claim that is not in the files; never delete a documented step, add an alternative; never add `|| true` or `--force`; never stub or remove a
     package; Never touch tests. You cannot run commands or reach the network here: decide from the error and the files, edit the files, then stop.
- `ticketTask(owner, repo, issue: Issue, feedback)`: Tirion's task for a "first ticket", one problem SonarQube reports in a project that already sets up fine.
  Paragraphs: fix one problem that SonarQube reports in owner/repo, which works today and must keep working; where it is ("app/jobs.py, line 42"), the rule with
  its severity and type in lower case, and SonarQube's message word for word; first read the code around the line and find out what it is meant to do, then change as
  little as possible, so that the problem is really gone and nothing else behaves differently; the feedback; the rules: only this problem, never silence the rule (no
  NOSONAR, no noqa, no disabled checks), never touch tests, requirements or the README, cannot run commands or reach the network.
- `stepCheck(before: number, after: number): string | null`: a changed README must still give a new hire commands to run. `after` is 0:
  "the changed README gives a new hire no setup commands to run (it gave N before)."; fewer than before: "the changed README gives a new hire 1 setup commands; it gave 2 before.";
  else null.

The texts never contain "undefined" or three line breaks in a row.

Tests: `node --import tsx --test tests/fix-task.test.ts`
