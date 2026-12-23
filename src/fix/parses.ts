// Is this file still code? A project's setup doesn't load every file, so a new hire can pass although a change broke one.
import { spawnSync } from "node:child_process";
import path from "node:path";
import ts from "typescript";
import { PYTHON } from "../bins.js";
import { fileAt, git } from "./job.js";
import type { Job } from "./types.js";

const SCRIPT = /^[.][cm]?[jt]sx?$/;
const READ_PYTHON = ["import ast, sys", "try: ast.parse(sys.stdin.buffer.read())", "except SyntaxError as e: print(f'line {e.lineno}: {e.msg}')"].join("\n");

function scriptError(file: string, text: string): string | null {
  const compilerOptions = { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext };
  const first = ts.transpileModule(text, { fileName: file, reportDiagnostics: true, compilerOptions }).diagnostics?.[0];
  if (!first) return null;
  const place = first.file?.getLineAndCharacterOfPosition(first.start ?? 0);
  return `line ${(place?.line ?? 0) + 1}: ${ts.flattenDiagnosticMessageText(first.messageText, " ")}`;
}

function jsonError(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (e: any) {
    return String(e.message);
  }
}

/** Where a file stops being code, or null. It only reads: nothing is run. Other kinds of files are always fine. */
export function parseError(file: string, text: string): string | null {
  const kind = path.extname(file).toLowerCase();
  if (SCRIPT.test(kind)) return scriptError(file, text);
  if (kind === ".json") return jsonError(text);
  if (kind !== ".py") return null;
  const r = spawnSync(PYTHON, ["-I", "-c", READ_PYTHON], { input: text, encoding: "utf8", timeout: 20_000 });
  return r.stdout?.trim() || null;
}

function breaks(job: Job, file: string): string | null {
  const error = parseError(file, fileAt(job, "HEAD", file));
  if (!error || parseError(file, fileAt(job, job.state.baseSha, file))) return null; // it is fine, or it was broken before the fix
  return `${file} is no longer code (${error})`;
}

/** The first file that was code before the fix and no longer is, with the place, or null. */
export const brokenFile = (job: Job): string | null =>
  git(job, "-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", "--diff-filter=AM", job.state.baseSha, "HEAD").out
    .split("\n").filter(Boolean).map((file) => breaks(job, file)).find(Boolean) ?? null;