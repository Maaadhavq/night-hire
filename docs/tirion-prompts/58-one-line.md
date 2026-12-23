The letter of the night of 23 December said the same thing three times: once for Python 3.12, once for 3.13 and once for 3.14. It listed 10 pull requests where there are 4, and the P.S. counted "10 of these pull requests". A reader who looks for the one thing to do has to skip the copies.

In `src/report/story.ts`:

- `ready(project)`: one entry for each pull request. All records of a pull request carry the same title and the same proof, so the first one is enough.
- `problems(project)`: the same problem with the same next step is one line that names all the versions it was seen on: `(Python 3.12, 3.13, 3.14)`, with `versionList`. Two different problems stay two lines, in the order they were found.

The letter, the page, the counts in the headings and the P.S. use these two functions, so nothing else changes. What is no longer used goes: the import of `versionName`.

Tests: `node --import tsx --test tests/report-letter.test.ts tests/report-page.test.ts tests/report.test.ts`
