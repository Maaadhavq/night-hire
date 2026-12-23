// Reads a README and generates container setup scripts, re-exporting types, command parsing, and script generation.
export type { Finding, Lang, Step } from "./readme/types.js";
export { coreCommand, splitComment, stripPrompt, translateWindows } from "./readme/command.js";
export { prose } from "./readme/blocks.js";
export { extractSetupScript } from "./readme/plan.js";
export { postgresFor, prerequisites } from "./readme/needs.js";
export { failedStep, toShellScript } from "./readme/script.js";
