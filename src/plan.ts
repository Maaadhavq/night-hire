// Plan for setting up a repository based on its README.
import { extractSetupScript, prerequisites, toShellScript, type Finding, type Step } from "./readme.js";

export const README_NAMES = ["README.md", "readme.md", "Readme.md", "README.rst", "README.txt", "README"];
export const ENV_EXAMPLES = [".env.example", ".env.sample", "env.example"];

export type Lang = "python" | "node";

export function langOf(image: string): Lang {
  return image.includes("node") ? "node" : "python";
}

export interface Plan {
  steps: Step[];
  findings: Finding[];
  prereqs: string[];
}

export function planSteps(readme: string, files: string[], lang?: Lang): Plan {
  const { steps, findings } = extractSetupScript(readme, lang);

  if (steps.length === 0) {
    if (files.includes("requirements.txt") && lang !== "node") {
      steps.push({ n: 1, command: "pip install -r requirements.txt", source: "inferred", kind: "setup" });
    } else if (files.includes("package.json") && lang !== "python") {
      steps.push({ n: 1, command: "npm install", source: "inferred", kind: "setup" });
    }
  }

  const prereqs = prerequisites(readme, steps, lang);
  return { steps, findings, prereqs };
}

export function planScript(plan: Plan): string {
  return toShellScript(plan.steps, plan.prereqs);
}
