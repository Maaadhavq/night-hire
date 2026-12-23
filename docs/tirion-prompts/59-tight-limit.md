The first run of the rebuilt crew was stopped after 20 minutes, because of this: Gemma's free limit is 16,000 input tokens a minute, and one request for that project was bigger. The crew waited eight times for the next minute, 16 minutes in all, and could not take one step. Then it handed the project to a person with "Tirion made no change", and never asked the next model.

Tirion says it itself: "if one request exceeds the limit, waiting cannot clear it and a model with a larger token quota is the fix". Its last line also says how far it got: `tirion: failed after 51s, no tool calls, …`.

In `src/fix/tirion.ts`:

- `runSession`: when the crew has already waited for a new minute and Tirion's output still says `no tool calls`, waiting makes no sense, and the session ends. A session that gets somewhere between two limits goes on as before, up to 8 waits.
- `tryModels`: a session that ended at its per-minute limit is no answer. The model rests for 30 minutes, the log says `<model> stays at its per-minute limit; Tirion continues on the next model`, and the next model gets the task. With none left the fix waits, as with used-up daily quotas.

Tests: `node --import tsx --test tests/fix-tirion.test.ts tests/fixer-loop.test.ts tests/fixer.test.ts`
