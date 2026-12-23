Build the morning letter as a web page, `src/report/page.ts`, then replace the old `src/report.ts` with a short file that writes both forms.
Read `src/report/night.ts`, `src/report/diary.ts`, `src/report/story.ts`, `src/report/letter.ts`, `src/report/words.ts`, `src/report/letter.css` (finished: don't change it; its first line names the classes) and `tests/report-page.test.ts`.

## `src/report/page.ts`

`page(night): string`: one self-contained HTML document. No scripts, nothing loaded from elsewhere: the stylesheet is read from `letter.css` next to this file (`new URL("./letter.css", import.meta.url)`) into a `<style>` element. Every text from a
night goes through `escapeHtml`; after that `` `code` `` becomes `<code>`. Links only for addresses that start with `https://`, otherwise just the text.

In a `<main>`:

1. `<header>` with two `<span>`s: `<b>Night Hire</b> · morning letter`, and "Wed 23 Dec, 02:04 to 08:34 IST" (", still running" when it is).
2. `<div class="letter">`: `<h1>Good morning,</h1>`, the opening and "Can a stranger run it today?" as `<p>`.
3. `<ul class="answer">` with one `<li>` per state, `<li class="works"><b>2</b> yes</li>`: `works` "yes", `fixed` "fixed tonight, for you to review", `needs` "need you", and only when there are any `waiting` "waiting for Tirion".
4. A table of projects and versions for Python, and one for Node, each in a `<div class="scroll">` and only when it has projects. The head row: "Project" and the versions (`<th scope="col">`). Each project a row on one line: its name (`<th scope="row">`), then one
   `<td>` per version with a `<span>`: class `works` "works", `fixed` "fixed, #1" (the text is a link to the pull request), `waiting` "waiting", `needs` "needs you"; an empty `<td></td>` where it wasn't checked.
5. The letter's sections as `<h2>`, `<p class="intro">` and a list, with the same words as in `letter.ts`: Ready for your review, First tickets, Needs you (an `<ol>`), Waiting for Tirion. Project names are `<b>`. Export small helpers from `letter.ts` or
   `story.ts` rather than writing the same sentences twice.
6. `<h2>How the night went</h2>`: the night as one line, an inline `<svg viewBox="0 0 760 96" role="img" aria-label="The night from 02:04 to 08:34: 9 first days, 2 Tirion sessions, 2 planned kills">`. Time runs from x = 20 (start) to x = 740 (end); the base line
   is at y = 74 in `var(--soft)`. From back to front:
   - every full hour in India Standard Time (UTC+5:30, so at minute 30 in UTC): a line from y 24 to 74 in `var(--line)` and "03:00" centred at y = 90;
   - every RESULT event: a line from y 54 to 74, `stroke="var(--works)"` when its message begins with "pass", `stroke="var(--needs)"` when it begins with "fail";
   - every FIX event that begins "Tirion is fixing" or "Tirion gets another try": from y 38 to 74, `stroke="var(--fixed)"`;
   - every kill: from y 18 to 74 in `var(--kill)`, with "kill -9" centred at y = 12 in the same colour, but no text when the last such text is less than 60 to the left.
   Lines are 2 wide. Below it `<ul class="legend">`, each `<li>` with an `<i>` in the colour as background: works "got through", needs "got stuck", fixed "Tirion at work", kill "killed on purpose" (only when there were kills).
   Then the diary, when it has entries: `<ul class="diary">`, each `<li><time>02:04</time><span>First day. …</span></li>`.
7. What went wrong (`<h2>` and a list), then `<div class="letter">` with "See you tonight,<br>your new hire" and the postscript.
8. `<footer>`: "9 first days · slowest: sensor-dashboard, 2 min · 2 Tirion sessions · model bill: $0 (free tiers) · every line of the night log is chained by hash: `npx tsx src/cli.ts verify` checks it".

The `<title>` is "Morning letter, Wed 23 Dec".

## `src/report.ts`, new

`buildMorningReport({ nightId, runsDir, workDir }): { markdown: string; html: string }`: reads the night, builds both, writes `morning-report.md` and `morning-report.html` into `<runsDir>/<nightId>/` (creates it when missing), returns both. `src/cli.ts` and
`src/replay.ts` use it.

Tests: `node --import tsx --test tests/report*.test.ts`
