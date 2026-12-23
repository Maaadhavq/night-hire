// Night Hire check workflow definition.
import {
  defineWorkflow,
  inputStep,
  toolStep,
  outputStep,
} from "@future-agi/omega-core";

export function checkWorkflow() {
  const steps: any[] = [
    inputStep(),
    toolStep("clone", "clone_repo", {
      arguments: {
        owner: "{{input.owner}}",
        repo: "{{input.repo}}",
        runId: "{{input.runId}}",
      },
      retry: {
        maxAttempts: 3,
        backoffMs: 5000,

      },
    }),
    toolStep("read", "read_readme", {
      arguments: {
        dir: "{{nodes.clone.content.dir}}",
        repo: "{{input.repo}}",
      },
    }),
    toolStep("plan", "plan_script", {
      arguments: {
        readme: "{{nodes.read.content.readme}}",
        files: "{{nodes.read.content.files}}",
        image: "{{input.image}}",
        repo: "{{input.repo}}",
      },
    }),
    toolStep("attempt", "attempt_setup", {
      arguments: {
        dir: "{{nodes.clone.content.dir}}",
        script: "{{nodes.plan.content.script}}",
        stepCount: "{{nodes.plan.content.stepCount}}",
        database: "{{nodes.read.content.database}}",
        image: "{{input.image}}",
        runId: "{{input.runId}}",
        repo: "{{input.repo}}",
      },
    }),
    toolStep("diagnose", "diagnose_failure", {
      arguments: {
        exitCode: "{{nodes.attempt.content.exitCode}}",
        timedOut: "{{nodes.attempt.content.timedOut}}",
        failedStep: "{{nodes.attempt.content.failedStep}}",
        stdoutTail: "{{nodes.attempt.content.stdoutTail}}",
        stderrTail: "{{nodes.attempt.content.stderrTail}}",
        errors: "{{nodes.attempt.content.errors}}",
        findings: "{{nodes.plan.content.findings}}",
        hasReadme: "{{nodes.read.content.hasReadme}}",
        repo: "{{input.repo}}",
      },
    }),
    outputStep("out", {
      inputFrom: "nodes.diagnose",
    }),
  ];

  return defineWorkflow({
    id: "night-hire-check",
    name: "Night Hire Check",
    description: "Workflow to check if a repository follows its README",
    steps,
    outputNodeId: "out",
  }).workflow ?? {};
}
