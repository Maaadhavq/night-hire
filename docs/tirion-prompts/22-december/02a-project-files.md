Build piece 1a of Night Hire: the project files only. This follows your plan in docs/tirion-plan.md.

Rules for this run: do not run `npm install` or any command that needs the network, and do not write outside this folder
(nobody is here to approve those; I will install the dependencies right after you finish).

Create exactly these files:

1. `package.json`:
   - `"name": "night-hire"`, `"version": "0.1.0"`, `"private": true`, `"type": "module"`, `"license": "Apache-2.0"`,
     `"engines": { "node": ">=22.18" }`.
   - `"dependencies"`: `"@future-agi/omega-core": "^1.9.0"`, `"@future-agi/omega-sdk": "^1.9.0"`,
     `"@future-agi/omega-memory": "^1.9.0"`.
   - `"devDependencies"`: `"typescript": "^5.9.0"`, `"tsx": "^4.20.0"`, `"@types/node": "^22.0.0"`.
   - `"scripts"`: `"build": "tsc -p ."`, `"test": "node --import tsx --test tests/*.test.ts"`,
     `"shift": "tsx src/cli.ts shift"`, `"replay": "tsx src/cli.ts replay"`.
2. `tsconfig.json`: `strict: true`, `target: ES2022`, `module: NodeNext`, `moduleResolution: NodeNext`, `outDir: dist`,
   `rootDir: .`, `include: ["src", "tests"]`, `skipLibCheck: true`.
3. `.env.example` with these lines and empty values: `GEMINI_API_KEY=`, `SONAR_TOKEN=`, `GITHUB_TOKEN=`,
   `NIGHT_HIRE_MODEL=google:gemma-4-31b-it`, `NIGHT_HIRE_FALLBACK_MODEL=qwen3-8b-16k`. Never put real values in it.
4. `.gitignore`: keep what is there and add `dist/`, `.night-hire/`, `*.tmp`.
5. `README.md`: a title, then two sentences on what Night Hire does (every night a "new hire" agent tries to set up each of
   my repos using only its README in a fresh container; the crew finds why it gets stuck, Tirion fixes it on a branch, and a
   second fresh new hire must succeed before a pull request opens), a "Status: under construction for the WeMakeDevs Night
   Shift hackathon" line, and a "Built with" section: "Tirion (Sonar) builds the code; Omega (Future AGI) runs the agents;
   SonarQube Cloud gates every change. Claude Code (Anthropic) helped with research, planning and the build prompts."

Leave `config/targets.json` and `docs/` as they are. Finish when the five files exist.
