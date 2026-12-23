import { echoModel, chatCompletionsModel, modelRouter } from "../node_modules/@future-agi/omega-core/dist/framework.js";
import { createProviderFromModel } from "../node_modules/@future-agi/omega-core/dist/models.js";
import type { ModelProvider } from "../node_modules/@future-agi/omega-core/dist/types.js";

export function makeModel(env: NodeJS.ProcessEnv = process.env): ModelProvider {
  if (env.NIGHT_HIRE_MODEL === "echo") {
    return echoModel();
  }

  const googleModel = env.NIGHT_HIRE_MODEL || "google:gemma-4-31b-it";
  const ollamaModel = env.NIGHT_HIRE_FALLBACK_MODEL || "qwen3-8b-16k";

  const googleProvider = createProviderFromModel(googleModel, {
    env: { GEMINI_API_KEY: env.GEMINI_API_KEY },
  });

  const ollamaProvider = chatCompletionsModel({
    baseUrl: env.NIGHT_HIRE_LOCAL_URL ||"http://127.0.0.1:11434/v1",
    model: ollamaModel,
    apiKey: "dummy",
  });

  return modelRouter({
    id: "night-hire-router",
    providers: [googleProvider, ollamaProvider],
    policy: "ordered",
  });
}

export function describeModels(env: NodeJS.ProcessEnv = process.env): string {
  const googleModel = env.NIGHT_HIRE_MODEL || "google:gemma-4-31b-it";
  const ollamaModel = env.NIGHT_HIRE_FALLBACK_MODEL || "qwen3-8b-16k";
  return `${googleModel} -> ollama:${ollamaModel}`;
}
