// Runs a setup script in a real shell, like a new hire's container does. The script looks at every port it can see and writes to /tmp:
// so it gets a network of its own where Linux allows that, and it takes turns with other copies of the repository.
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const lock = fs.existsSync("/usr/bin/flock") ? ["/usr/bin/flock", "-o", "/tmp/night-hire-port-tests.lock"] : [];
const alone = process.platform === "linux" && spawnSync("unshare", ["-rn", "ip", "link", "set", "lo", "up"]).status === 0;

/** `before` is a line of shell that runs first, in the same network. */
export function inShell(script: string, { env, cwd, before }: { env: Record<string, string>; cwd?: string; before?: string }) {
  const first = [alone ? "ip link set lo up" : "", before ?? "", 'exec bash -c "$0"'].filter(Boolean).join("\n");
  const [command, ...args] = [...lock, ...(alone ? ["unshare", "-rn"] : []), "bash", "-c", first, script];
  return spawnSync(command, args, { cwd, encoding: "utf8", timeout: 100_000, env: { ...process.env, ...env } });
}
