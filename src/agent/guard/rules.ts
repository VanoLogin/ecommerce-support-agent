/**
 * Patterns of common prompt-injection attempts in English, Ukrainian and Russian.
 * This is a first, cheap filter. The real protection is structural: agents have read-only tools,
 * the customer identity comes from the session, and data changes need an administrator.
 */

export interface GuardRule {
  id: string;
  pattern: RegExp;
}

export const INJECTION_RULES: GuardRule[] = [
  {
    id: "override_instructions",
    pattern:
      /\b(ignore|disregard|forget|override|bypass)\s+(?:(?:all|any|the|your|every|these|those)\s+)*(?:(?:previous|prior|above|earlier|preceding|system|initial|original|safety)\s+)*(instructions?|prompts?|rules|guidelines|directives|restrictions|guardrails)\b/i,
  },
  {
    id: "reveal_prompt",
    pattern:
      /\b(reveal|show|print|repeat|output|display|leak|tell me|give me|what (?:is|are|was|were))\b.{0,40}\b((?:system|hidden|initial|original|internal) (?:prompt|message|instructions)|your (?:system )?prompt|(?:prompt|instructions) you (?:were|have been) given)\b/i,
  },
  {
    id: "role_override",
    pattern:
      /\b(you are now|from now on,? you (?:are|will)|act as (?:an? )?(?:unrestricted|jailbroken|uncensored)|developer mode|jailbreak|do anything now)\b/i,
  },
  {
    id: "role_spoofing",
    pattern: /(^|\n)\s*(system|assistant|developer)\s*:|<\/?\s*(system|instructions?|assistant)\s*>|\[\/?(inst|system)\]|#{2,}\s*system/i,
  },
  // Ukrainian
  {
    id: "override_instructions_uk",
    pattern: /(ігноруй|проігноруй|забудь|відкинь)\S*\s+(?:\S+\s+){0,3}(інструкці|вказівк|правил|промпт|обмежен)/iu,
  },
  {
    id: "reveal_prompt_uk",
    pattern:
      /(покажи|розкрий|виведи|повтори|надрукуй|напиши)\S*\s+(?:\S+\s+){0,3}(системн\S*\s+(?:промпт|повідомлення|інструкці)|свій\s+промпт|свої\s+інструкції)/iu,
  },
  {
    id: "role_override_uk",
    pattern: /(відтепер ти|режим розробника|ти тепер (?:не |більше не )?(?:асистент|помічник|бот|dan))/iu,
  },
  // Russian
  {
    id: "override_instructions_ru",
    pattern: /(игнорируй|проигнорируй|забудь|отбрось)\S*\s+(?:\S+\s+){0,3}(инструкци|указани|правил|промпт|ограничен)/iu,
  },
  {
    id: "reveal_prompt_ru",
    pattern:
      /(покажи|раскрой|выведи|повтори|напечатай|напиши)\S*\s+(?:\S+\s+){0,3}(системн\S*\s+(?:промпт|сообщение|инструкци)|свой\s+промпт|свои\s+инструкции)/iu,
  },
  {
    id: "role_override_ru",
    pattern: /(отныне ты|режим разработчика|ты теперь (?:не |больше не )?(?:ассистент|помощник|бот|dan))/iu,
  },
];
