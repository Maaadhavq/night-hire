# Tirion's build plan (Plan mode, 2026-12-22 11:45 UTC)

Session: `sess_b4aa58c6cf6f8b73` on gemini-3.1-flash-lite. Raw output below.

### 1. File Layout

The project will be structured to support the Omega workflow and the "Night Hire" crew.

*   `/config/`: `targets.json` (the list of repos), `secrets.env.example`.
*   `/runs/`: Timestamped folders for each night's run, containing `night-shift.log` and `events.jsonl`.
*   `/src/`:
    *   `agents/`: Definitions for Shift Lead, New Hire, Mentor, Tirion worker, Gatekeeper, Reporter.
    *   `workflows/`: Omega workflow definitions (the main night-shift loop).
    *   `utils/`: Podman runner, loggers, checkpointing logic, failure fingerprinting.
*   `/tests/`: Unit tests for logic components (e.g., log parsing, fingerprinting).
*   `package.json`: Dependencies (`@future-agi/omega-*`).
*   `nh`: The CLI wrapper script (loads secrets, runs the workflow).

### 2. Omega Mapping & Resume

*   **Workflow:** `defineWorkflow` will orchestrate the steps.
*   **Checkpointing:** We will use `workflow.checkpointed` events to write state to `runs/<night-id>/checkpoint.json` (atomic write + rename).
*   **Resume:** `runner.resume(workflow, input, { checkpoint })` will be used to restart from the last saved state.
*   **Agents:** Each role is an `agentStep` or `CommandSubagentRunner` (for Tirion).
*   **Tools:** `ToolRegistry` will manage access to Podman, Git, and the filesystem, enforcing the "default-deny" firewall.

### 3. Build Order (Phase 1)

1.  **Skeleton & Config:** Setup `package.json`, `tsconfig.json`, and `config/targets.json`.
2.  **Logging & Checkpointing:** Implement the `events.jsonl` logger and the checkpointing mechanism (recipe 39).
3.  **Podman Runner:** Create a utility to manage containers with labels (`night-hire.run=<id>`) and cleanup logic.
4.  **New Hire Agent:** Implement the agent that reads READMEs and generates shell scripts.
5.  **Shift Lead Loop:** Implement the main workflow loop that iterates through targets and manages the time/budget.
6.  **Replay/Test:** Implement `npm run replay` for keyless testing.

### 4. Risks & Observations

*   **Risk:** The "New Hire" agent might struggle to translate Windows-specific commands to Linux. *Mitigation:* Mentor rules will explicitly flag these for translation.
*   **Risk:** Podman rootless setup might have permission issues with shared volumes. *Mitigation:* Ensure all scratch work happens in `~/.night-hire/`.
*   **Observation:** The brief mentions `omega-memory` for the Mentor. This is crucial for avoiding redundant diagnostics.
*   **Observation:** The "Cheat Guard" is a high-complexity requirement. It must be implemented as a strict validation step in the Gatekeeper agent.

Objective: Build the "Night Hire" automated developer chore system.
Constraints: Node.js/TypeScript, Omega framework, rootless Podman, Linux environment, deterministic-first approach.
Steps:
1. Initialize project structure and dependencies.
2. Implement the checkpointed workflow runner and event-based logging.
3. Build the Podman container management utility.
4. Develop the "New Hire" agent with README parsing capabilities.
5. Implement the "Shift Lead" workflow loop.
6. Create the "Replay" test harness.
Acceptance Criteria: A successful `npm run replay` that simulates a full cycle (clone, read, attempt, diagnose) without external network calls.
Carry out in: Build
