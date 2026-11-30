/** Deterministic checks applied to a customer message before any model sees it. */
import { INJECTION_RULES } from "./rules.js";

export type GuardVerdict =
  { ok: true } | { ok: false; reason: "empty_message" | "message_too_long" } | { ok: false; reason: "prompt_injection"; rules: string[] };

/** Removes invisible characters and unifies look-alike forms so that patterns cannot be dodged with them. */
export function normalizeInput(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Ids of the injection rules the text matches. */
export function matchInjectionRules(text: string): string[] {
  const normalized = normalizeInput(text);
  return INJECTION_RULES.filter((rule) => rule.pattern.test(normalized)).map((rule) => rule.id);
}

export function inspectInput(text: string, maxChars: number): GuardVerdict {
  if (normalizeInput(text).length === 0) return { ok: false, reason: "empty_message" };
  if (text.length > maxChars) return { ok: false, reason: "message_too_long" };
  const rules = matchInjectionRules(text);
  return rules.length > 0 ? { ok: false, reason: "prompt_injection", rules } : { ok: true };
}
