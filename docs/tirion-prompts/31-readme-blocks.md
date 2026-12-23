Build `src/readme/blocks.ts`: the parts of a README. Read `src/readme/types.ts` and `src/readme/command.ts` first. Don't copy from the old `src/readme.ts`; write this from the task.

- `codeLines(readme): CodeLine[]`: every non-empty line of every code block, trimmed, in order. Go through the README line by line and keep a small state (in a block or not, its language, the headings, the last text line).
  - A block starts with three or more backticks or tildes, also when it is indented in a list. Its language is the first word after them, in lower case (`""` when there is none). It ends at a line with the same character, at
    least as many of them, and nothing else. A block that never ends goes on to the last line.
  - `block` counts the blocks from 1. `headings` are the headings above it, outermost first: a new heading replaces those of its own level and below. `intro` is the last line of text before the block; a heading or an
    earlier block makes it `""`.
  - A long command split over lines is one command: a line that ends with a space and `\` (a space and `` ` `` in `WINDOWS_FENCES` blocks) goes on in the next one; join them with one space.
  - A here-document is one command: a line that ends with `<<EOF`, `<<'EOF'`, `<< "EOF"` or `<<-EOF` (any word) goes on, with its line breaks, up to and including the line that is only that word. Not in Windows blocks.
  - `alternative` marks another way to do the same: true for a whole block whose `intro` starts with the word "or", "alternatively", "optional" or "optionally" (ignore case, and leading `#`, `*`, `_`, `>`, `-` or spaces).
    Inside a block, a comment line decides for the lines below it, up to the next comment or empty line: `# or with uv` is true, `# then` is false. A new block starts with false.
    Comment lines themselves are in the result (`readCommand` drops them later).
- `prose(readme): string`: the lines outside the code blocks, joined with line breaks. The same rules for where a block starts and ends: share the code.
- `numberedCommands(readme): Command[]`: for READMEs without code blocks: in every numbered line of the prose (`1. ` or `1) `), each `` `inline code` `` that is a known command with at least two words, read with
  `readCommand(text, "bash")`.
- `envFileCommand(readme): string | null`: a settings file asked for in words, outside code blocks: "Copy `.env.example` to `.env`", "Rename the .env.sample file to .env", "duplicate env.example as `.env`" give `cp .env.example .env` and so
  on. Null when there is none, when both names are the same, or when the second is longer than `.env` (`.env.local`).

Tests: `node --import tsx --test tests/readme-blocks.test.ts tests/readme-command.test.ts`
