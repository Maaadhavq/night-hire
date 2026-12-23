Build `src/fix/sonarqube.ts`: SonarQube's word on a pull request. What SonarQube finds goes back to Tirion, and a fix is only finished when the gate is green.
Read `src/fix/types.ts`, `src/fix/job.ts`, `src/fix/handover.ts`, `src/fix/records.ts` and the test.

SonarQube Cloud's web API is `https://sonarcloud.io/api/<path>?<query>`; public projects need no token. When `SONAR_TOKEN` is set, send `Authorization: Bearer <token>`. Give every request 20 seconds
(`AbortSignal.timeout`). When the network fails, the answer is null; an error answer (404) is JSON like any other.

Exports:

- `gateOf(project, pr: number, sha): Promise<string>`: `project_pull_requests/list?project=<project>` answers
  `{ pullRequests: [{ key: "7", status: { qualityGateStatus: "OK" }, commit: { sha: "…" } }] }`.
  No answer: `"PENDING"`. The pull request is not in the list, or there is no list (SonarQube doesn't know the project): `"NONE"`. Its `commit.sha` is not `sha`: `"PENDING"`, because that was the gate of an older
  commit. Else `qualityGateStatus` (`"OK"` or `"ERROR"`), or `"PENDING"` when it is missing.
- `issuesOf(project, pr): Promise<Issue[]>`: `issues/search` with `componentKeys=<project>`, `pullRequest=<n>`, `resolved=false`, `ps=100` answers `{ issues: [{ key, rule, severity, type, message, line, component, effort }] }`.
  `component` is `<project>:<file>`; `effort` is text like `5min`, `1h` or `1h30min` and becomes `effortMin`. No answer: an empty list.
- `openIssuesOf(project): Promise<Issue[]>`: open issues on the default branch: the same search without `pullRequest`, once with `types=BUG,VULNERABILITY` and once with `severities=BLOCKER,CRITICAL`; every issue once,
  in the order BLOCKER, CRITICAL, MAJOR, MINOR, INFO.
- `readSonarQube(job): Promise<Answer>`: for the pull request in `state.pr` and the project `<owner>_<repo>`:
  1. Wait for the gate: up to 10 times, sleep a minute (`job.ops.sleep(60_000)`), then ask `job.ops.gate(project, pr.number, <head sha>)`. Stop when it is neither `PENDING` nor `NONE`. A change to documents only may
     never get a gate: accept `NONE` at the third look.
  2. The issues: none when the gate is `NONE`, else `job.ops.issues` (which may be missing: none).
  3. Log `GATE`, `SonarQube gate on PR #7: OK`, and `, 1 new issue` or `, 3 new issues` after it when there are any, with `{ issues }` as data. Save `gate` and `sonarIssues` (their number) in the record.
  4. The gate is not `ERROR` and there are no issues: answer `go`.
  5. SonarQube has sent this fix back fewer than 2 times (`redos` by "sonarqube"): `sendBack` (not `tryAgain`: these repairs don't count as failed tries) with `by: "sonarqube"`, `progress: false`. The feedback says that
     the change works for a new hire, but SonarQube checked the pull request and its quality gate failed (or: found new problems), then one line per issue with its file, line, message, rule and severity,
     ("- app/jobs.py, line 42: <message> (python:S6903, critical)"), then: repair exactly these in the files, keep the rest of your change, and do not silence the rule (no NOSONAR, no disabled checks).
  6. Otherwise: small leftovers with a gate that isn't red are fine, answer `go`. A red gate: `handOver` with the reason `SonarQube's quality gate still fails` and a comment that says the gate failed on this pull request, Tirion
     could not repair it, so it is "not ready" (these words) and is left for a person.

Tests: `node --import tsx --test tests/fix-sonarqube.test.ts`
