Night Hire · Tue 22 Dec · worked 22:42 to 23:46 IST (1 h 4 min), still running; never interrupted

Last night a new hire tried to set up 16 of your repos using only their READMEs, each time in a brand-new container.

**Can a stranger run it today?   3 yes · 2 fixed tonight · 11 need you**

### Needs you (11)
1. beacon: setup failed on Python 3.12, Python 3.13, Python 3.14 for a reason the rules don't know yet (the night log has the error); neither of Tirion's fixes passed a fresh new hire.
2. code-Tracker: the README gives no commands to run, so the new hire couldn't check it.
3. EPI-Graph: setup failed on Node 22; the Mentor's reading: pip not installed.
4. got-quiz-app: the README gives no commands to run, so the new hire couldn't check it.
5. linguistic-alpha: it needs an API key, and the README doesn't say how to get one or run without it.
6. mandate-retry-sequencer: setup failed on Python 3.13, Python 3.14; the Mentor's reading: uv missing.
7. onlabel: setup failed on Python 3.12, Python 3.13, Python 3.14 for a reason the rules don't know yet (the night log has the error).
8. PAD-peripheral-artery-disease-detection: setup failed on Python 3.12, Python 3.13, Python 3.14 for a reason the rules don't know yet (the night log has the error).
9. sales-etl-pipeline: setup failed on Python 3.12, Python 3.13, Python 3.14 for a reason the rules don't know yet (the night log has the error).
10. sensor-dashboard: setup failed on Node 22 for a reason the rules don't know yet (the night log has the error).
11. sensor-data-pipeline: the code imports a package the requirements don't list (Python 3.12, Python 3.13, Python 3.14); Tirion found no safe change.

### Fixed tonight (2)
Each pull request passed a second new hire in a brand-new container. None is merged: they wait for you.
- employee-management-api: Night Hire: make the README setup work on python:3.14-slim on Python 3.14: https://github.com/Maaadhavq/employee-management-api/pull/1 (SonarQube gate passed)
- inventory-management-api: Night Hire: Raise pydantic to 2.12.0 and psycopg2-binary to 2.9.11 for Python 3.14 support on Python 3.14: https://github.com/Maaadhavq/inventory-management-api/pull/1 (SonarQube gate passed)

### Works for a stranger (3)
- csv-to-json-converter (Python 3.12, Python 3.13, Python 3.14)
- job-finder (Python 3.12, Python 3.13, Python 3.14)
- student-management-cli (Python 3.12, Python 3.13, Python 3.14)

### What went wrong
- Nothing went wrong last night.

Numbers: 39 setup attempts · slowest: PAD-peripheral-artery-disease-detection, 3 min · Tirion sessions: 8 · Mentor model answers: 8 · pull requests: 2 · cost: $0 (free tiers)