// Tirion's free models, daily quotas, per-minute limits, rest states, and session budgets.
import path from "node:path";
import { workDir } from "../paths.js";
import { loadJson, saveJson } from "../state.js";

export function fixModels(): string[] {
  const raw = process.env.NIGHT_HIRE_FIX_MODELS || "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3-flash-preview,gemma-4-26b-a4b-it";
  return raw.split(",").map(s => s.trim()).filter(Boolean);
}

/** A model on this computer makes the change it is told, but it can't work one out: no first tickets for it. */
export function canDesign(model: string): boolean {
  return !model.includes("/") || model.startsWith("google/");
}

export function dailyQuotaUsedUp(text: string): boolean {
  const lower = text.toLowerCase();
  const hasQuota = lower.includes("resource_exhausted") || lower.includes("exceeded your current quota") || lower.includes("quota exceeded");
  if (!hasQuota) return false;
  const namesDay = lower.includes("perday") || lower.includes("per day") || /retry in [0-9]+h/.test(lower) || lower.includes("limit: 500") || lower.includes("limit: 1000") || lower.includes("limit: 1500");
  const namesMinute = lower.includes("perminute") || lower.includes("per minute");
  if (!namesDay) return false;
  if (namesMinute) return false;
  return true;
}

export function perMinuteWait(text: string): number | null {
  if (dailyQuotaUsedUp(text)) return null;
  const lower = text.toLowerCase();
  const hasLimit = lower.includes("resource_exhausted") || lower.includes("exceeded your current quota") || lower.includes("rate limit") || lower.includes("429");
  if (!hasLimit) return null;

  const match = text.match(/(?:wait|retry\s+in)\s+(\d+(?:\.\d+)?)s/i);
  let seconds = 60;
  if (match) {
    seconds = Math.ceil(Number.parseFloat(match[1]));
  }
  return Math.min(seconds + 5, 120);
}

export function overloaded(text: string): boolean {
  if (dailyQuotaUsedUp(text)) return false;
  const lower = text.toLowerCase();
  const isQuota = lower.includes("resource_exhausted") || lower.includes("exceeded your current quota") || lower.includes("quota exceeded");
  if (isQuota) return false;

  const hasTerm = lower.includes("high demand") || lower.includes("overloaded") || lower.includes("unavailable") || lower.includes("server error");
  const hasCode = /\b(500|502|503)\b/.test(text);
  return hasTerm || hasCode;
}

function quotaPath(nightId: string): string {
  return path.join(workDir, "fixes", `quota-${nightId}.json`);
}

export function rest(nightId: string, model: string, minutes: number) {
  const file = quotaPath(nightId);
  const data = loadJson(file, {});
  const until = Date.now() + minutes * 60 * 1000;
  data[model] = until;
  saveJson(file, data);
}

export function isResting(nightId: string, model: string): boolean {
  const file = quotaPath(nightId);
  const data = loadJson(file, {});
  const until = data[model];
  if (!until) return false;
  return Date.now() < until;
}

function budgetPath(nightId: string): string {
  return path.join(workDir, "fixes", `tirion-budget-${nightId}.json`);
}

export function tirionBudget(): number {
  const val = process.env.NIGHT_HIRE_TIRION_BUDGET;
  if (val !== undefined) {
    const parsed = Number.parseInt(val, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 18;
}

export function takeSession(nightId: string): boolean {
  const budget = tirionBudget();
  const file = budgetPath(nightId);
  const data = loadJson(file, { used: 0 });
  const used = data.used || 0;
  if (used >= budget) {
    return false;
  }
  data.used = used + 1;
  saveJson(file, data);
  return true;
}
