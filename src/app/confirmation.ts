/** Recognises a typed yes/no answer to a pending confirmation. Anything else is treated as a new message. */

const YES = new Set([
  "yes",
  "y",
  "yep",
  "yeah",
  "ok",
  "okay",
  "confirm",
  "sure",
  "так",
  "ага",
  "добре",
  "підтверджую",
  "да",
  "хорошо",
  "подтверждаю",
  "ок",
]);
const NO = new Set(["no", "n", "nope", "cancel", "decline", "ні", "не треба", "скасувати", "нет", "не надо", "отмена"]);

/** Returns true or false for an unambiguous answer, undefined otherwise. */
export function interpretConfirmation(text: string): boolean | undefined {
  const answer = text
    .trim()
    .toLowerCase()
    .replace(/[.!,]+$/u, "");
  if (YES.has(answer)) return true;
  if (NO.has(answer)) return false;
  return undefined;
}
