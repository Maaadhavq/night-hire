Build `src/readme/script.ts` (the plan as a bash script for the container), then replace the old `src/readme.ts` with a short file that only re-exports the new parts.
`tests/readme-script.test.ts` runs the script in a real shell. `src/podman.ts` reads its output later: the `::step` and `::ready::` lines are for it.

## `src/readme/script.ts`

- `failedStep(stdout): number`: the number of the last `::step <n>::` in the text, or 0.
- `toShellScript(steps: Step[], prereqs: string[] = []): string`: lines joined with line breaks, starting with `set -e`:
  1. Only when there is a run step: a shell function `nh_ports` that prints the ports something listens on, in hex, one per line, sorted, each once. In `/proc/net/tcp` and `/proc/net/tcp6` the fourth column is `0A` for a
     listening socket, and the second is `<address>:<port>`. No other tool is there in a slim image (no ss, no lsof, no netstat); awk, sort, comm, seq and tail are.
  2. Only when a step holds `apt install` or `apt-get install`: `export DEBIAN_FRONTEND=noninteractive`, a file `/etc/apt/apt.conf.d/99night-hire` with `APT::Get::Assume-Yes "true";`, and
     `timeout 300 apt-get update -qq || true` (a slim image has no package lists, and nobody answers apt's question).
  3. When there are prerequisites: `echo "::step 0::"`, then each one with `timeout 900 ` before it.
  4. For each step `echo "::step <n>::"`, then the step.
- A setup or test step: `sudo` (with its options) is dropped, at the start and after `&&`, because the new hire is root in the container. Shell builtins (`.`, `source`, `cd`, `export`, `alias`, `set`, `unset`) change the
  shell itself, so they are written as they are. Everything else gets `timeout 900 ` before it, and `timeout 900 env ` when it starts with `NAME=value`.
- A run step starts the app in the background and waits until it opens a port it did not have before, with a limit of 90 seconds for a server and 300 for a script. Tests shorten these with the environment variables
  `NH_SERVER_WAIT` and `NH_SCRIPT_WAIT` (in the script: `${NH_SERVER_WAIT:-90}`). Its output goes to `/tmp/nh-run.log`. Every second:
  - there is a new port: print `::ready:: the app answered on port <decimal number>` and stop waiting;
  - the process has ended: with exit code 0 print `::ready:: finished` and stop waiting; else print `::step <n>:: exited <code>` and the last 60 lines of its output, and exit with its code.
  Out of time: a server failed: print `::step <n>:: the app never started listening (waited <s> s)` and the last 60 lines, and `exit 97`. A script is fine: print `::ready:: still running after <s> s`.
  After that: stop the process (first gently, a second later with `kill -9`; it may be gone already), and print the last 20 lines of its output. `set -e` is on: a command that may fail needs `|| true` or an `if`.

## `src/readme.ts`, new

A comment that says what the reader does, and re-exports: the types `Finding`, `Lang`, `Step`; `coreCommand`, `splitComment`, `stripPrompt`, `translateWindows`; `prose`; `extractSetupScript`; `postgresFor`, `prerequisites`; `failedStep`,
`toShellScript`. Everything that imports from `./readme.js` keeps working.

Tests: `node --import tsx --test --test-timeout=60000 tests/readme-script.test.ts`, then `node --import tsx --test tests/readme*.test.ts tests/container-script.test.ts tests/new-hire-cases.test.ts`
