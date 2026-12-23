import path from "node:path";
import { fileURLToPath } from "node:url";

export function tirionArgs(o: { worktreeDir: string; task: string; model: string; resume?: string }): string[] {
  const args: string[] = [];

  // Resume
  if (o.resume) {
    args.push("--resume", o.resume);
  } else {
    args.push("--mode", "build");
  }

  // Prompt
  args.push("--prompt", o.task);
  args.push("--prompt-permission-mode", "fail-on-ask");

  // Build provider and base model
  const at = o.model.indexOf("/");
  const provider = at < 0 ? "google" : o.model.slice(0, at);
  const name = o.model.slice(at + 1);
  const local = provider !== "google";
  const small = local || name.startsWith("gemma");

  args.push("--build-provider-profile", provider);
  args.push("--build-base-model", name);

  // Model-specific flags
  if (!small) {
    args.push("--reasoning-effort", "low");
  } else {
    const instructionsPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "config",
      "small-model.md"
    );
    args.push("--instructions-file", instructionsPath);
    args.push("--allow-tool", "read_slice");
    args.push("--allow-tool", "grep");
    args.push("--allow-tool", "glob");
    args.push("--allow-tool", "apply_patch");
    args.push("--allow-tool", "write_file");
  }

  // Local model flags
  if (local) {
    args.push("--reasoning-effort", "off");
    args.push("--max-output-tokens", "2500");
  }

  // No subagents and worktree directory
  args.push("--no-subagents");
  args.push("-C", o.worktreeDir);

  return args;
}