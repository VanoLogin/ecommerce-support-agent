/** Entry node: clears per-turn state and stops unsafe input before any model sees it. */
import { settings } from "../../config/settings.js";
import type { AgentDeps } from "../deps.js";
import { inspectInput } from "../guard/inspect.js";
import { logInjectionAttempt } from "../guard/security-log.js";
import { lastHumanText } from "../history.js";
import { guessLanguage } from "../language.js";
import { TURN_RESET, type AgentNode } from "../state.js";

export function createGuardNode(deps: Pick<AgentDeps, "logger">): AgentNode {
  return async (state, config) => {
    const text = lastHumanText(state.messages);
    const verdict = inspectInput(text, settings.limits.messageMaxChars);
    if (verdict.ok) return { ...TURN_RESET };

    if (verdict.reason === "prompt_injection") {
      logInjectionAttempt(deps.logger, { source: "pattern", rules: verdict.rules }, state.messages, config);
    }
    // The blocked text never reaches a model, so the language is guessed from the alphabet.
    return { ...TURN_RESET, outcome: "refused", reason: verdict.reason, language: guessLanguage(text) };
  };
}
