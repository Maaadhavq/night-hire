Build "first tickets" in `src/fix/ticket.ts`. A new hire who got a project running gets one small, real problem to fix, picked from what SonarQube already reports. The same workflow does it, so a ticket is guarded,
proven by new hires and checked by SonarQube like every other change.
Everything you need is shown below this page; `src/fixer.ts` shows how a flow is started.

- `pickTicket(issues: Issue[]): Issue | null`: the most serious problem that a small change can fix.
  - Severity BLOCKER or CRITICAL, or MAJOR when it is a BUG. At most 20 minutes of `effortMin` (missing counts as 0).
  - Never one that needs a decision: rules that start with `secrets:`, `docker:`, `githubactions:`, `yaml:`, `kubernetes:`, `terraform:`, or with `<language>security:` (such as `pythonsecurity:`).
  - Never in files that aren't the project's own running code: folders `test`, `tests`, `__tests__`, `node_modules`, `vendor`, `dist`, `build`, `downloads` anywhere in the path; files `test_*.py`, `*_test.py`,
    `*.test.*`, `*.spec.*`, `*.min.*`.
  - Order: severity, then bugs before everything else, then the smaller effort.
- `ticketId(issue): string`: the first 12 hex digits of the sha1 of `sonar:<key>`.
- `tryTicket(r: CheckResult, ctx: { nightId, event, owner }, ops: FixOps): Promise<void>`: after a check that passed; at most one ticket per project and night.
  1. Nothing for a check that did not pass, or when `ops.openIssues` is missing.
  2. Tonight's tickets are in `<workDir>/fixes/tickets-<nightId>.json` as `{ [repo]: <ticket id> | "none" }`. This repo is in there: if that fix `goesOn`, run its flow (it resumes); return either way.
  3. Ask `ops.openIssues("<owner>_<repo>")`. Secrets in the code (`secrets:` rules) are for a person: log `TICKET`, `needs you: SonarQube found 2 secret(s) in the code (app/config.py line 30, app/config.py line 34); change them,
     then take them out`, with `{ secrets }` as data. Never print more than the file and the line.
  4. Pick the ticket and write it (or "none") into tonight's file. None: return.
  5. A record for this ticket exists already (`loadRecord`): log `TICKET`, `the most serious small problem is already in hand (PR #4)`, or its status when it has no pull request, and return.
  6. Log `TICKET`, `first ticket for the new hire: <message> (<rule>, <file> line <line>)`, with `{ issue }`. Start the flow as `tryFix` does, with `ticket: issue` in the state, the branch `night-hire/<repo>/<ticket id>`, and as the
     failure a copy of the check with status `fail`, cause `sonar-ticket`, `fixKind: "code"`, the summary = SonarQube's message, the ticket id as fingerprint and no `failedStep`.
- In `src/fixer.ts` export `giveTicket(r, ctx, ops = defaultOps)`, which calls `tryTicket`.

Tests: `node --import tsx --test tests/fix-ticket.test.ts`
