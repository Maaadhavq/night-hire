# The night of 23 December 2026

6 hours and 30 minutes alone, from 02:04:34 to 08:34:41 India time. Nobody touched the crew.

| | |
| --- | --- |
| Projects | 15, each on Python 3.14, 3.13 and 3.12, or on Node 22 |
| Checks | 117 finished, with 585 steps |
| Work for a stranger, everywhere | 7 projects |
| Did not, when the crew first came by | 8 projects: 4 with a pinned package that has no build for Python 3.14, 2 without a system library they need, 2 whose README has no steps at all |
| Pull requests | 4, each proven by new hires on all three Python versions, each with a green SonarQube gate |
| Still waiting for a fix | 4: the free models' daily quota was used up at 02:24 |
| Killed on purpose | 3 times with `kill -9`: at 04:05:24 and 06:09:55 in the middle of a setup, at 05:58:19 while it was waiting |
| Finished work that ran again | none |
| Code | commit `eb04f89`. Most of it was by Claude Code; Tirion has rebuilt it since. [How it was built](../../docs/how-it-was-built.md) |

## Hour by hour

- **02:04** The first project, `employee-management-api`, does not install on Python 3.14. Tirion's earlier pull request for it is proven again,
  this time until the app answers on its port, and it falls short: a second package is missing. Tirion adds it. New hires get the app answering on 3.14, 3.12 and 3.13. SonarQube: green. That took four and a half minutes.
- **02:09 to 02:22** The earlier pull request for `inventory-management-api` still holds. `sensor-data-pipeline` takes two turns of Tirion and `beacon` three: when a new hire gets further than the one before,
  the change is kept and Tirion gets the next problem.
- **02:24** The third and last free model is used up for the day. Four problems have to wait; the crew says so in the letter.
- **02:26 to 02:40** The other two Python versions of every project.
- **From then on** it keeps watch: every ten minutes it looks for new commits, every two hours it checks everything again. The results stay the same.
- **04:05, 05:58, 06:09** The night runner pulls the plug, as planned. Twelve seconds later the crew is back, with the same night and the same round. The two checks that were cut off go on at the setup;
  cloning, reading and planning are not done again.
- **07:49** The laptop joins another Wi-Fi, and Linux inside it loses the internet until the end. 31 checks could not clone their project.
  The crew notes them as its own errors and changes no project's result. The half-hourly push of this log fails as well: the last one that worked is from 07:28. The rest went up by hand at 08:37, after the night, when Linux had been started again. Since that night the crew waits when the internet is gone.
- **08:34** The shift ends and the letter is written.

## One flaw in the log

Every event carries the hash of the one before it, so a line that is changed later shows. At 06:09:57 two programs wrote in the same millisecond: the note about the kill and the note about the restart (events 645 and 646).
Both name event 644 as the one before them, so no later event vouches for event 645. GitHub's copy from 06:23 has the same line. The other 1,020 events are in order.

The crew's own check found this in the morning. Now one program writes at a time, and four programs that write at once are part of the tests ([the task for Tirion](../../docs/tirion-prompts/44-night-log.md)).

## What is in this folder

| File | |
| --- | --- |
| `night-shift.log` | every step, to read |
| `events.jsonl` | the same as data; each event carries the hash of the one before |
| `morning-report.md`, `morning-report.html` | the letter, as the crew wrote it that morning |
| `chaos-plan.json` | when the three kills were planned |

## Check it yourself

What the log proves, and its chain of hashes:

```bash
npx tsx src/cli.ts proof --night night-20261223-0204
```

GitHub got a copy of the log ten times during the night, the first at 02:37:22 and the tenth at 07:28:59, and [keeps its own times of these pushes](https://github.com/Maaadhavq/night-hire/activity?ref=evidence%2Fnight-20261223-0204) (point at a time to see it exactly). The last three copies arrived together at 08:37, when the internet was back. The same as text, in UTC, which is 5 hours and 30 minutes behind India:

```bash
curl -s 'https://api.github.com/repos/Maaadhavq/night-hire/activity?ref=refs/heads/evidence/night-20261223-0204' | grep timestamp
```

Each of these copies is, byte for byte, the beginning of the log in this folder:

```bash
F=runs/night-20261223-0204/events.jsonl
for c in $(git log --reverse --format=%h origin/evidence/night-20261223-0204); do
  n=$(git show $c:$F | wc -l); git show $c:$F | cmp - <(head -n $n $F) && echo "$c: $n events, the same"
done
```
