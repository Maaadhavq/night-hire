Claude Code reviewed `src/log.ts`. One finding, and it matters: when half a line is at the end of `events.jsonl`, `readTailState` writes the whole file again (`fs.writeFileSync(eventsPath, valid, …)`). That empties the file first, so a `kill -9` at that moment loses the log of the whole night.

Cut the file where the half line begins, with `fs.truncateSync` (it counts bytes, not characters), and leave everything before it alone. Change nothing else.

Tests: `node --import tsx --test tests/log-writers.test.ts tests/log.test.ts`
