The night's Fixer goes on when the free Gemini requests of the day are used up. Two other kinds of model still work then: `gemma-4-26b-a4b-it` (Google, at most 16,000 input tokens a minute) and a model on the computer itself, written as `<provider profile>/<name>`, for example `ollama/qwen3-8b-16k:latest`.
But Tirion adds about 20,000 tokens of instructions and tools to every request, more than either of them can take. So they get our own short instructions and only the tools they need.

## `src/fix/tirion-args.ts` (new)

`tirionArgs(o: { worktreeDir: string; task: string; model: string; resume?: string }): string[]`, the command line of one Tirion session, in this order:

1. `--resume <resume>` when there is one, else `--mode build`.
2. `--prompt <task>`, `--prompt-permission-mode fail-on-ask`.
3. `--build-provider-profile <provider>`, `--build-base-model <name>`. In `<provider>/<name>` only the first `/` separates. Without a `/` the provider is `google`.
4. What the model needs:
   - A Gemini model: `--reasoning-effort low`.
   - A small model, which is every model whose provider is not `google` and every one whose name begins with `gemma`: `--instructions-file` with the absolute path of `config/small-model.md` in this repository (found from `import.meta.url`), and `--allow-tool` once for each of `read_slice`, `grep`, `glob`, `apply_patch`, `write_file`.
   - A model on the computer itself (the provider is not `google`) also gets `--reasoning-effort off` and `--max-output-tokens 2500`: it would use up its answer with thinking. Gemma refuses `--reasoning-effort`, so it gets none.
5. `--no-subagents`, `-C <worktreeDir>`.

## Where it is used

- `src/worker.ts`: `runTirionFix` starts with `tirionArgs(options)` in place of its own list. Nothing else in it changes.
- `src/fix/models.ts`: `fixModels()` has `gemma-4-26b-a4b-it` as the last model of its default list: its free quota is a separate one.
- `src/models.ts`: the address of the Mentor's local model comes from `NIGHT_HIRE_LOCAL_URL`, if set.

Tests: `node --import tsx --test tests/worker-small.test.ts tests/worker.test.ts tests/fix-models.test.ts tests/models.test.ts`
