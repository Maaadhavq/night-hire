// One fix in a small world, ready for a single step of the flow. Set the NIGHT_HIRE folders before importing this.
import { failure, world } from "./world.js";

export const NIGHT = "night-20261224-0200";

/** A job on disk for the only repo of a world, on its own branch. `state` overrides what it remembers. */
export async function jobIn(w: ReturnType<typeof world>, fp: string, over: object = {}, state: object = {}) {
  const { openJob, saveState, takeBranch } = await import("../../src/fix/job.js");
  saveState({
    fp, nightId: NIGHT, owner: "o", branch: `night-hire/${w.name}/${fp}`, failure: failure(w.name, fp, NIGHT, over),
    defaultBranch: "main", baseSha: "", redos: [], left: 0, seen: [], receipts: {}, ...state,
  } as any);
  const job = openJob(fp, w.ops as any, w.event);
  takeBranch(job);
  return job;
}

/** Commits what is in the clone, as Tirion's turn number `turn` would leave it. */
export async function commitTurn(job: any, turn: number) {
  const { git } = await import("../../src/fix/job.js");
  git(job, "add", "-A");
  git(job, "commit", "-q", "-m", "Night Hire: a change", "-m", `Tirion session: sess_${turn}\nAttempt: ${turn}\n\nNight-Hire-Task: ${job.state.fp}`);
}
