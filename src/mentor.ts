// Mentor agent to assist with setup failures.
import { runAgent } from "@future-agi/omega-core";
import { makeModel } from "./models.js";

export function mentorAnswer(raw: string): string | null {
  // Drop <thought>...</thought> blocks, including an unclosed one running to the end.
  const withoutThoughts = raw.replace(/<thought>[\s\S]*?(?:<\/thought>|$)/gi, "");
  for (const line of withoutThoughts.split("\n")) {
    const clean = line.replace(/^[*\s`]+/, "").replace(/[*\s`]{1,99}$/, "");
    if (/^cause:.+; fix: (doc|code|needs-you|infra)/i.test(clean)) {
      return clean.slice(0, 200);
    }
  }
  return null;
}

export async function askMentor(repo: string, tails: string): Promise<string | null> {
  const prompt = `Repository: ${repo}\nEnd of the setup log:\n${tails.slice(-3000)}`;
  const instructions = [
    "You help a new developer whose setup failed.",
    "You see only the end of the log.",
    "Reply with exactly one line: cause: <words>; fix: doc|code|needs-you|infra",
    "doc is for the README, code is for the project's files, infra is for network or registry trouble, needs-you is for missing secrets, databases or anything a person must decide.",
  ].join(" ");

  try {
    const provider = makeModel() as any;
    const result = await runAgent(
      { name: "Mentor", instructions, model: provider.id },
      prompt,
      { providers: [provider], providerDefaults: false }
    );
    const content = (result as any)?.content || (result as any)?.text || "";
    return mentorAnswer(content);
  } catch {
    // A model that is down never stops the night.
    return null;
  }
}
