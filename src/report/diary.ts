// Produces a short diary of the night from the new hire's point of view.
import { clock } from "./words.js";
import type { Night, NightEvent } from "./night.js";

export interface Entry {
  time: string;
  text: string;
}

export function unreachable(message: string): boolean {
  const msg = String(message ?? "");
  const lower = msg.toLowerCase();
  const cloneIdx = lower.indexOf("git clone failed");
  if (cloneIdx === -1) {
    return false;
  }
  const afterClone = lower.slice(cloneIdx + "git clone failed".length);
  const keywords = ["unable to access", "could not resolve", "couldn't connect", "timeout", "timed out"];
  return keywords.some((kw) => afterClone.includes(kw));
}

export function diary(night: Night): Entry[] {
  const events = night?.events ?? [];
  const entries: { seq: number; time: string; text: string }[] = [];

  // 1. First START
  const startEvent = events.find((e) => e.kind === "START");
  if (startEvent) {
    entries.push({
      seq: startEvent.seq,
      time: clock(Date.parse(startEvent.ts)),
      text: "First day. Nobody is here to ask, so I read the README.",
    });
  }

  // 2. First RESULT fail (not no-setup-steps, crew-error, network)
  const failResult = events.find((e) => {
    if (e.kind !== "RESULT" || !e.msg) {
      return false;
    }
    const lower = e.msg.toLowerCase();
    if (!lower.startsWith("fail: ")) {
      return false;
    }
    if (/no-setup-steps|crew-error|network/.test(lower)) {
      return false;
    }
    return true;
  });
  if (failResult && failResult.repo) {
    entries.push({
      seq: failResult.seq,
      time: clock(Date.parse(failResult.ts)),
      text: `${failResult.repo} does not start, and I did exactly what the README says.`,
    });
  }

  // 3. First PR
  const prEvent = events.find((e) => e.kind === "PR");
  if (prEvent && prEvent.repo) {
    entries.push({
      seq: prEvent.seq,
      time: clock(Date.parse(prEvent.ts)),
      text: `The first fix is ready: ${prEvent.repo}. New hires who had never seen it got through.`,
    });
  }

  // 4. First TICKET beginning "first ticket"
  const ticketEvent = events.find((e) => {
    if (e.kind !== "TICKET" || !e.msg) {
      return false;
    }
    return e.msg.toLowerCase().startsWith("first ticket");
  });
  if (ticketEvent && ticketEvent.repo) {
    entries.push({
      seq: ticketEvent.seq,
      time: clock(Date.parse(ticketEvent.ts)),
      text: `${ticketEvent.repo} works, so I ask for something to do: one small problem from SonarQube's list.`,
    });
  }

  // 5. CHAOS (up to 3)
  const chaosEvents = events.filter((e) => e.kind === "CHAOS").slice(0, 3);
  chaosEvents.forEach((chaos, idx) => {
    const chaosIdx = events.indexOf(chaos);
    const nextChaos = chaosEvents[idx + 1];
    const nextChaosIdx = nextChaos ? events.indexOf(nextChaos) : events.length;
    const intervalEvents = events.slice(chaosIdx + 1, nextChaosIdx);

    const prefix = idx === 0 ? "Somebody pulls my plug (`kill -9`)." : "And again.";
    let suffix = "";

    const resumeEvent = intervalEvents.find((e) => {
      if (e.kind !== "RESUME" || !e.msg) {
        return false;
      }
      const m = /skipped\s+(\d+)\s+finished\s+step\(s\)/i.exec(e.msg);
      if (!m) {
        return false;
      }
      const steps = Number.parseInt(m[1], 10);
      return steps > 0;
    });

    if (resumeEvent) {
      const m = /skipped\s+(\d+)\s+finished\s+step\(s\)/i.exec(resumeEvent.msg!);
      const steps = Number.parseInt(m![1], 10);
      const stepWord = steps === 1 ? "1 step is done, and stays done." : `${steps} steps are done, and stay done.`;
      suffix = ` I come back and go on with ${resumeEvent.repo} in the middle: ${stepWord}`;
    } else {
      const restartEvent = intervalEvents.find((e) => {
        if (e.kind !== "RESTART" || !e.msg) {
          return false;
        }
        return e.msg.toLowerCase().startsWith("picked up");
      });
      if (restartEvent) {
        suffix = " I come back, and nothing is lost.";
      }
    }

    entries.push({
      seq: chaos.seq,
      time: clock(Date.parse(chaos.ts)),
      text: prefix + suffix,
    });
  });

  // 6. Internet Gone
  let internetGoneEvent: NightEvent | undefined = events.find((e) => {
    if (e.kind !== "WAIT" || !e.msg) {
      return false;
    }
    return e.msg.toLowerCase().startsWith("no internet");
  });

  if (!internetGoneEvent) {
    const unreachableErrors = events.filter((e) => e.kind === "ERROR" && unreachable(e.msg));
    if (unreachableErrors.length >= 2) {
      internetGoneEvent = unreachableErrors[0];
    }
  }

  if (internetGoneEvent) {
    entries.push({
      seq: internetGoneEvent.seq,
      time: clock(Date.parse(internetGoneEvent.ts)),
      text: "The internet is gone. No project is to blame for that.",
    });

    // 7. Internet Back (first WAIT after internetGoneEvent starting with "the internet is back")
    const goneIndex = events.indexOf(internetGoneEvent);
    const internetBackEvent = events.slice(goneIndex + 1).find((e) => {
      if (e.kind !== "WAIT" || !e.msg) {
        return false;
      }
      return e.msg.toLowerCase().startsWith("the internet is back");
    });
    if (internetBackEvent) {
      entries.push({
        seq: internetBackEvent.seq,
        time: clock(Date.parse(internetBackEvent.ts)),
        text: "The internet is back, and so am I.",
      });
    }
  }

  // 8. Last END
  const endEvent = events.slice().reverse().find((e) => e.kind === "END");
  if (endEvent) {
    entries.push({
      seq: endEvent.seq,
      time: clock(Date.parse(endEvent.ts)),
      text: "End of my shift. Tomorrow is my first day again.",
    });
  }

  entries.sort((a, b) => a.seq - b.seq);
  return entries.map(({ time, text }) => ({ time, text }));
}
