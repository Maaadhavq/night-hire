Finish build piece 1a of Night Hire. `package.json`, `tsconfig.json` and `.env.example` already exist: do not touch
them, and do not touch any `.env` file. Do not run commands that need the network or write outside this folder.

Do exactly these two things:

1. `.gitignore`: keep everything already in it and add three lines at the end: `dist/`, `.night-hire/`, `*.tmp`.
2. `README.md` (replace it if it exists):
   - Title: `# Night Hire`
   - Two sentences: every night a "new hire" agent tries to set up each of my repos using only its README, in a fresh
     container. The crew finds why it gets stuck, Tirion fixes it on a branch, and a second fresh new hire must succeed
     before a pull request opens.
   - The line: `Status: under construction for the WeMakeDevs Night Shift hackathon (17 to 23 Dec 2026).`
   - A `## Built with` section with these bullets: `Tirion (Sonar) writes the code.` / `Omega (Future AGI) runs the agents.` /
     `SonarQube Cloud gates every change.` / `Claude Code (Anthropic) helped with research, planning and the build prompts.`

Finish when both files are written.
