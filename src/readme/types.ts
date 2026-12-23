// Shared types for the README reader that turns documentation into Linux commands.

export type Lang = "python" | "node";

export interface Step {
  n: number;
  command: string;
  source: "readme" | "inferred";
  kind?: "setup" | "run" | "test";
  background?: boolean;
  server?: boolean;
  readyCheck?: { port: number };
}

export type FindingKind =
  | "windows-only"
  | "needs-secret"
  | "no-setup-steps"
  | "usage-examples-skipped"
  | "docker-step-skipped"
  | "local-model-step-skipped"
  | "other-system-step-skipped"
  | "other-language-step-skipped";

export interface Finding {
  kind: FindingKind;
  message: string;
  severity: "info" | "warning" | "error";
}

export interface CodeLine {
  text: string;
  lang: string;
  block: number;
  headings: string[];
  intro: string;
  alternative: boolean;
}

export interface Command {
  command: string;
  comment: string;
  translated: boolean;
}
