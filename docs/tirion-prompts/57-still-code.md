The first real tickets, tried without publishing anything, showed two gaps:

- The small model on the laptop changed `return () => { stop = true; };` into `return () => { stop = true; }.catch(() => {});`. That is no JavaScript. The guard and three new hires let it through, because the project's setup never loads that file.
- For a setup problem the new hires are the proof: it failed before, it works now. For a ticket they only show that nothing broke. So a ticket needs a model that can work out a change by itself, and the small one can't.

## `src/fix/parses.ts` (new)

- `parseError(file: string, text: string): string | null`: where the text stops being code, as `line <n>: <message>`, or null. Scripts (`.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, `.cts`): the first diagnostic of TypeScript's `transpileModule`. `.json`: `JSON.parse`. `.py`: Python's `ast.parse`, with `PYTHON` from `src/bins.ts`. Every other kind of file: null. It only reads, nothing is ever run.
- `brokenFile(job: Job): string | null`: goes through the files that the fix added or changed (between `job.state.baseSha` and `HEAD`). The first one with an error now and none before gives `<file> is no longer code (<error>)`.

## Where it is used

- `src/bins.ts`: `PYTHON`, the fixed path of Python 3.
- `src/fix/gatekeeper.ts`: `guardFix`, right after the check for silenced rules. A broken file is logged as `GUARD`, `rejected <fp>: …`, and goes back to Tirion like a careless edit, with the place in the feedback.
- `src/fix/models.ts`: `canDesign(model: string): boolean`: false for a model on this computer (`<provider>/<name>` with another provider than `google`).
- `src/fix/tirion.ts`: `tryModels` leaves out the models that can't design when the job is a ticket.
- `src/fix/ticket.ts`: `tryTicket` returns at once, without a word, while no model that can design is free.

Tests: `node --import tsx --test tests/fix-parses.test.ts tests/fix-gatekeeper.test.ts tests/fix-ticket.test.ts tests/fix-tirion.test.ts`
