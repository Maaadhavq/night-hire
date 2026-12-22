import test from "node:test";
import { describeModels, makeModel } from "../src/models.js";
import assert from "node:assert";

test("the model router describes its chain and falls back to echo", async () => {

  // Mocking process.env for tests
  const originalEnv = process.env;

  try {
    process.env.NIGHT_HIRE_MODEL = "echo";
    const provider = makeModel();
    assert.ok(provider, "Provider should be created");

    process.env.NIGHT_HIRE_MODEL = "google:gemma-4-31b-it";
    const description = describeModels();
    assert.strictEqual(description, "google:gemma-4-31b-it -> ollama:qwen3-8b-16k");
  
    console.log("models.test.ts passed");
  } finally {
    process.env = originalEnv;
  }

});
