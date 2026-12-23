Small fix in `src/log.ts` and its tests. Do not run commands that need the network or write outside this folder.

The night must survive a `kill -9`. A kill can land in the middle of `appendFileSync`, leaving a half-written last line in
`events.jsonl`. Today `openNightLog` would then crash on `JSON.parse(lastLine)` when the crew restarts, and `verifyChain`
would throw instead of reporting.

1. In `openNightLog`, when reopening an existing `events.jsonl`: if the last line does not parse as JSON, cut it off
   (rewrite the file without it, using a temp file and `fs.renameSync`), continue the chain from the last good line, and
   write a `REPAIR` event that says how many bytes were dropped. Do the same check for `night-shift.log` only by making sure
   the file ends with a newline (append one if it does not).
2. In `verifyChain`, a line that does not parse is reported as `{ ok: false, brokenAt: <line number> }`, never thrown.
3. Add tests to `tests/log.test.ts`:
   - reopening the same night after three events continues the chain: a fourth event, and `verifyChain` is still ok with 4
     lines;
   - a half-written last line (append `{"seq":4,"ts":` without a newline) is repaired on reopen: the next event works, a
     `REPAIR` event is in the file, and `verifyChain` is ok;
   - `verifyChain` on a file with a malformed middle line returns `ok: false` with the right line number and does not throw.

Run `npm test` and `npx tsc -p . --noEmit` and fix until both pass.
