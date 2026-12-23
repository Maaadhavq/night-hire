// Who wrote the product code? Counts the lines of src/ and bin/ as they are now, by the commit that wrote each line.
// A commit counts as Tirion's only when its message says so ("Tirion: …" or "Built with Tirion"), and as Claude Code's
// when it says "written by" or "fixed by Claude Code". Anything else is "not stated". Empty lines don't count.
// Usage: node docs/tirion-prompts/share.mjs [commit]            (this script is by Claude Code)
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const GIT = ["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git", "C:/Program Files/Git/cmd/git.exe"].find((f) => fs.existsSync(f));
if (!GIT) throw new Error("git isn't in one of its usual places");
const git = (...args) => {
  const r = spawnSync(GIT, args, { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
/** The commit to look at: one of this repository, found by how its hash begins. */
function commitFor(wanted) {
  if (!wanted) return "HEAD";
  const found = git("rev-list", "--all").split("\n").find((hash) => hash.startsWith(wanted));
  if (!found) throw new Error("no commit of this repository begins like that");
  return found;
}
const rev = commitFor(process.argv[2]);
function authorOf(message) {
  if (/^Tirion: /.test(message) || /Built with Tirion/.test(message)) return "Tirion";
  return /(written|fixed)\s+by\s+Claude\s+Code/i.test(message) ? "Claude Code" : "not stated";
}
const author = new Map(git("log", "--format=%H%x01%B%x02", rev).split("\x02").map((c) => c.trim().split("\x01")).filter((c) => c.length === 2).map(([hash, message]) => [hash, authorOf(message)]));

const all = { Tirion: 0, "Claude Code": 0, "not stated": 0 }, rows = [];
for (const file of git("ls-tree", "-r", "--name-only", rev, "src", "bin").trim().split("\n")) {
  const count = { Tirion: 0, "Claude Code": 0, "not stated": 0 };
  let hash = "";
  for (const line of git("blame", "-w", "--line-porcelain", rev, "--", file).split("\n")) {
    if (/^[0-9a-f]{40} \d+ \d+/.test(line)) hash = line.slice(0, 40);
    else if (line.startsWith("\t") && line.trim()) count[author.get(hash) ?? "not stated"]++;
  }
  for (const who of Object.keys(all)) all[who] += count[who];
  rows.push([file, count]);
}
const lines = Object.values(all).reduce((a, b) => a + b, 0);
const row = (name, c) => `${name.padEnd(28)}${String(c.Tirion).padStart(7)}${String(c["Claude Code"]).padStart(13)}${String(c["not stated"]).padStart(12)}`;
console.log(["file                         Tirion  Claude Code  not stated", ...rows.map(([f, c]) => row(f, c)), row("all", all)].join("\n"));
console.log(`\nTirion wrote ${Math.round((100 * all.Tirion) / lines)}% of the ${lines} lines of product code, at ${git("rev-parse", "--short", rev).trim()}.`);
