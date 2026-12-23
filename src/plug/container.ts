// A container that is only played, so the pull-the-plug test needs no Podman.
import fs from "node:fs";
import path from "node:path";
import type { RunOpts, RunResult } from "../podman.js";

export async function playedContainer(o: RunOpts, setupMs: number): Promise<RunResult> {
  await new Promise((resolve) => setTimeout(resolve, setupMs));

  const has = (file: string, text: string) => {
    const filePath = path.join(o.repoDir, file);
    return fs.existsSync(filePath) && fs.readFileSync(filePath, "utf8").includes(text);
  };

  if (has("requirements.txt", "pydantic==2.10.4") && o.image.includes("3.14")) {
    const PIP_WORDS = [
      "error: failed-wheel-build-for-install",
      "× Failed to build installable wheels for some pyproject.toml based projects",
      "╰─> pydantic-core"
    ].join("\n");

    return {
      exitCode: 1,
      timedOut: false,
      durationMs: setupMs,
      stdoutTail: "",
      stderrTail: PIP_WORDS,
      lastStep: 1
    };
  }

  return {
    exitCode: 0,
    timedOut: false,
    durationMs: setupMs,
    stdoutTail: "",
    stderrTail: "",
    lastStep: 2,
    ready: has("app.py", "") ? "the app answered on port 5000" : ""
  };
}