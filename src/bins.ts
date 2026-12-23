// Absolute paths of the programs Night Hire runs, so nothing is looked up through PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const pick = (...candidates: string[]) => candidates.find((c) => fs.existsSync(c)) ?? candidates[0];

export const GIT = pick("/usr/bin/git", "/usr/local/bin/git");
export const PYTHON = pick("/usr/bin/python3", "/usr/local/bin/python3");
export const GH = pick(path.join(os.homedir(), ".local", "bin", "gh"), "/usr/bin/gh", "/usr/local/bin/gh");
