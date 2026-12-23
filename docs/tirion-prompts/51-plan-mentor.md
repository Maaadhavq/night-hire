Build `src/plan.ts` (what a new hire does with a README) and `src/mentor.ts` (the agent that is asked when no rule knows a failure). Both come out of `src/tools.ts`, which the next task writes again; it still has its own copies for now.

## `src/plan.ts`

- `README_NAMES`: README.md, readme.md, Readme.md, README.rst, README.txt, README. `ENV_EXAMPLES`: .env.example, .env.sample, env.example.
- `type Lang = "python" | "node"`; `langOf(image)`: "node" for `docker.io/library/node:22-slim`, else "python".
- `interface Plan { steps: Step[]; findings: Finding[]; prereqs: string[] }` (`Step` and `Finding` from `src/readme.ts`). `prereqs` are installs of tools the README tells the reader to have, run before its first step.
- `planSteps(readme, files, lang?): Plan`: `extractSetupScript(readme, lang)`. When that gives no steps, the one obvious install, as step 1 with `source: "inferred"`, `kind: "setup"`: `pip install -r requirements.txt` when `files` has requirements.txt and `lang` is not "node";
  else `npm install` when it has package.json and `lang` is not "python". The findings stay as they are: the reader itself says when a README has no steps. `prereqs` come from `prerequisites(readme, steps, lang)`.
- `planScript(plan)`: `toShellScript(plan.steps, plan.prereqs)`.

The check and the new hires that prove a fix both use this, so they follow the same steps.

## `src/mentor.ts`

- `mentorAnswer(raw): string | null`: the model's one answer line, `cause: <words>; fix: doc|code|needs-you|infra` (any case), at most 200 characters. Models think out loud: drop `<thought>…</thought>`, also one that never ends. Take `*` and backticks off both ends of a line. No such line: null.
- `askMentor(repo, tails): Promise<string | null>`: an Omega agent, asked once.
  `runAgent({ name: "Mentor", instructions, model: provider.id }, prompt, { providers: [provider], providerDefaults: false })` from `@future-agi/omega-core`, with `provider = makeModel()` from `src/models.ts` (cast to `any`: Omega's types are stricter than its API). The answer is in `content`, else `text`.
  The prompt is `Repository: <repo>`, a line break, `End of the setup log:`, a line break, and the last 3000 characters of `tails`. The instructions say: it helps a new developer whose setup failed; it sees only the end of the log; it replies with exactly that one line; "infra" is for network or registry trouble, "needs-you" for
  missing secrets, databases or anything a person must decide. Any error means null: a model that is down never stops the night.

Tests: `node --import tsx --test tests/plan-mentor.test.ts`
