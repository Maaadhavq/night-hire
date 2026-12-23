// A small world for the fix flow: a real git remote in a temp folder, and fakes for Tirion, the containers, GitHub and
// SonarQube. Set NIGHT_HIRE_WORK_DIR and NIGHT_HIRE_RUNS_DIR before importing anything from src/.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { GIT } from "../../src/bins.js";

export const IMAGE = (v: string) => `docker.io/library/python:${v}-slim`;
export const README = "# App\n\n```bash\npip install -r requirements.txt\nuvicorn app:app\n```\n";

export const run = (over: object = {}) => ({ exitCode: 0, timedOut: false, durationMs: 1000, lastStep: 2, stdoutTail: "", stderrTail: "", ready: "the app answered on port 8000", ...over });
export const noWheel = run({ exitCode: 1, lastStep: 1, ready: "", stderrTail: "error: failed-wheel-build-for-install\n╰─> pydantic-core\nFailed to build installable wheels" });

export interface Issue { key: string; rule: string; severity: string; type: string; message: string; file: string; line: number; effortMin: number }

for (const who of ["AUTHOR", "COMMITTER"]) {
  process.env[`GIT_${who}_NAME`] = "test";
  process.env[`GIT_${who}_EMAIL`] = "test@example.com";
}

/** A remote with one commit, and everything the fix flow talks to. `die` may throw to act as a kill at that moment. */
export function world(tmp: string, name: string, files: Record<string, string>) {
  const remote = path.join(tmp, `${name}.git`);
  const seed = path.join(tmp, `${name}-seed`);
  const git = (cwd: string, ...args: string[]) => spawnSync(GIT, args, { cwd, encoding: "utf8" });
  fs.mkdirSync(seed, { recursive: true });
  git(tmp, "init", "-q", "--bare", "-b", "main", remote);
  git(seed, "init", "-q", "-b", "main");
  for (const [file, text] of Object.entries({ "README.md": README, ...files })) {
    fs.mkdirSync(path.dirname(path.join(seed, file)), { recursive: true });
    fs.writeFileSync(path.join(seed, file), text);
  }
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "first");
  git(seed, "push", "-q", remote, "main");

  const w = {
    name,
    events: [] as string[],
    /** Every gh call. */
    gh: [] as string[][],
    /** Every task Tirion was given. */
    asked: [] as any[],
    /** Every container run: the image it used. */
    ran: [] as string[],
    prs: [] as { number: number; url: string }[],
    turns: [] as ((dir: string) => object | void)[],
    gates: [] as string[],
    found: [] as Issue[][],
    open: [] as Issue[],
    container: (_read: (file: string) => string, _image: string): any => run(),
    die: (_moment: string) => {},
    file: (rev: string, file: string) => git(remote, "show", `${rev}:${file}`).stdout,
    event: (kind: string, _repo: string | null, _step: string | null, msg: string) => { w.events.push(`${kind} ${msg}`); },
    ops: {
      sh: (cmd: string, args: string[], cwd?: string) => {
        if (/gh$/.test(cmd)) {
          w.gh.push(args);
          if (args[1] === "list") return { code: 0, out: JSON.stringify(w.prs) };
          if (args[1] !== "create") return { code: 0, out: "" };
          w.die("before create");
          w.prs.push({ number: 7, url: `https://github.com/o/${name}/pull/7` });
          w.die("after create");
          return { code: 0, out: `${w.prs[0].url}\n` };
        }
        if (args.includes("push")) w.die("push");
        const r = spawnSync(cmd, args.map((a) => (a.startsWith("https://github.com/") ? remote : a)), { cwd, encoding: "utf8" });
        return { code: r.status ?? 1, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
      },
      tirion: async (o: any) => {
        w.die("before tirion");
        w.asked.push(o);
        const how = w.turns.shift()?.(o.worktreeDir) ?? {};
        w.die("after tirion");
        return { status: "succeeded", sessionId: `sess_${w.asked.length}`, stdoutTail: "", durationMs: 1, ...how } as any;
      },
      run: async (o: any) => {
        w.die(`container ${w.ran.length + 1}`);
        w.ran.push(o.image);
        return w.container((file) => fs.readFileSync(path.join(o.repoDir, file), "utf8"), o.image);
      },
      gate: async () => { w.die("gate"); return w.gates.shift() ?? "OK"; },
      issues: async () => w.found.shift() ?? [],
      openIssues: async () => w.open,
      sleep: async () => {},
      wheelFix: async () => ({ pkg: "pydantic", from: "2.10.4", to: "2.12.0" }),
      majors: async () => [],
      choice: async () => null,
    },
  };
  return w;
}

export const failure = (repo: string, fp: string, nightId: string, over: object = {}) => ({
  runId: `${nightId}-${repo}-3.14`, repo, image: IMAGE("3.14"), status: "fail" as const, failedStep: "1", cause: "no-wheel-for-python", fixKind: "code",
  fingerprint: fp, confident: true, summary: "A pinned version of pydantic-core has no ready-made build for this Python.", finishedAt: "2026-12-23T00:00:00Z", ...over,
});

export const setFile = (dir: string, file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
