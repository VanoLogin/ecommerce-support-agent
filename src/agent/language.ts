/** Language helpers that work without a model call. */

const UKRAINIAN_LETTERS = /[іїєґ]/i;
const CYRILLIC = /[\u0400-\u04FF]/;

/**
 * Rough language guess from the alphabet. Used only when the classifier has not run,
 * e.g. for a message blocked by the input guard.
 */
export function guessLanguage(text: string): string {
  if (UKRAINIAN_LETTERS.test(text)) return "uk";
  if (CYRILLIC.test(text)) return "ru";
  return "en";
}

/** Accepts ISO 639 codes such as `en` or `uk`; anything else falls back to English. */
export function normalizeLanguage(code: string | undefined): string {
  const value = (code ?? "").trim().toLowerCase();
  return /^[a-z]{2,3}$/.test(value) ? value : "en";
}
