// One New Hire check as an Omega workflow. Each tool step is a superstep, so Omega saves a checkpoint after each one;
// after a kill, the run resumes at the first step that had not finished.
import { defineWorkflow, inputStep, toolStep, outputStep } from "@future-agi/omega-core";

export function checkWorkflow() {
  const wf: any = defineWorkflow({
    id: "night-hire-check",
    name: "Night Hire check",
    description: "A new hire sets up one repo from its README in a fresh container; the Mentor explains a failure.",
    steps: [
      inputStep(),
      toolStep("clone", "clone_repo", {
        arguments: { owner: "{{input.owner}}", repo: "{{input.repo}}", runId: "{{input.runId}}" },
        retry: { maxAttempts: 3, backoffMs: 5000 },
      }),
      toolStep("read", "read_readme", { arguments: { dir: "{{nodes.clone.content.dir}}", repo: "{{input.repo}}" } }),
      toolStep("plan", "plan_script", {
        arguments: { readme: "{{nodes.read.content.readme}}", files: "{{nodes.read.content.files}}", image: "{{input.image}}", repo: "{{input.repo}}" },
      }),
      toolStep("attempt", "attempt_setup", {
        arguments: {
          dir: "{{nodes.clone.content.dir}}",
          image: "{{input.image}}",
          runId: "{{input.runId}}",
          script: "{{nodes.plan.content.script}}",
          stepCount: "{{nodes.plan.content.stepCount}}",
          database: "{{nodes.read.content.database}}",
          repo: "{{input.repo}}",
        },
      }),
      toolStep("diagnose", "diagnose_failure", {
        arguments: {
          repo: "{{input.repo}}",
          exitCode: "{{nodes.attempt.content.exitCode}}",
          timedOut: "{{nodes.attempt.content.timedOut}}",
          failedStep: "{{nodes.attempt.content.failedStep}}",
          stdoutTail: "{{nodes.attempt.content.stdoutTail}}",
          stderrTail: "{{nodes.attempt.content.stderrTail}}",
          errors: "{{nodes.attempt.content.errors}}",
          findings: "{{nodes.plan.content.findings}}",
          hasReadme: "{{nodes.read.content.hasReadme}}",
        },
      }),
      outputStep("out", { inputFrom: "nodes.diagnose" }),
    ],
  } as any);
  return wf.workflow ?? wf;
}
