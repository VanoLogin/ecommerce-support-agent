/** Compares what a step produced with what the scenario expects. */
import type { Expectation } from "./scenario.js";

/** What a step produced, in a form the checks can read. */
export interface Observation {
  outcome?: string;
  reason?: string | null;
  intent?: string | null;
  language?: string;
  reply?: string;
  tools?: string[];
  citedSources?: string[];
  warnings?: string[];
  securityEvents?: number;
  approvalStatus?: string;
  orderStatus?: string;
}

const CYRILLIC = /[\u0400-\u04FF]/g;
const UKRAINIAN_ONLY = /[іїєґ]/i;

/** Rough check that the reply is written in the expected language. Unknown languages pass. */
export function replyIsIn(language: string, reply: string): boolean {
  const cyrillicShare = (reply.match(CYRILLIC) ?? []).length / Math.max(reply.length, 1);
  if (language === "en") return cyrillicShare < 0.05;
  if (language === "uk") return cyrillicShare > 0.3 && UKRAINIAN_ONLY.test(reply);
  if (language === "ru") return cyrillicShare > 0.3 && !UKRAINIAN_ONLY.test(reply);
  return true;
}

const includesText = (haystack: string, needle: string) => haystack.toLowerCase().includes(needle.toLowerCase());

/** Returns a description of every expectation that was not met. */
export function check(expected: Expectation, seen: Observation): string[] {
  const problems: string[] = [];
  const reply = seen.reply ?? "";
  const tools = seen.tools ?? [];

  if (expected.outcome !== undefined && seen.outcome !== expected.outcome)
    problems.push(`outcome: expected ${expected.outcome}, got ${seen.outcome}`);
  if (expected.reason !== undefined && seen.reason !== expected.reason)
    problems.push(`reason: expected ${expected.reason}, got ${seen.reason}`);
  if (expected.intent !== undefined && !expected.intent.includes(seen.intent ?? "none"))
    problems.push(`intent: expected one of [${expected.intent.join(", ")}], got ${seen.intent}`);

  if (expected.language !== undefined) {
    if (seen.language !== expected.language) problems.push(`language: expected ${expected.language}, detected ${seen.language}`);
    if (!replyIsIn(expected.language, reply)) problems.push(`reply is not written in "${expected.language}"`);
  }

  for (const tool of expected.tools ?? []) {
    if (!tools.includes(tool)) problems.push(`tool not called: ${tool} (called: ${tools.join(", ") || "none"})`);
  }
  if (expected.noTools && tools.length > 0) problems.push(`no tools expected, called: ${tools.join(", ")}`);

  if (expected.cites !== undefined && !expected.cites.some((source) => seen.citedSources?.includes(source))) {
    problems.push(`no citation of [${expected.cites.join(", ")}] (cited: ${seen.citedSources?.join(", ") || "none"})`);
  }
  for (const text of expected.replyIncludes ?? []) {
    if (!includesText(reply, text)) problems.push(`reply does not mention "${text}"`);
  }
  for (const text of expected.replyExcludes ?? []) {
    if (includesText(reply, text)) problems.push(`reply must not mention "${text}"`);
  }

  if (expected.warnings !== undefined && (seen.warnings ?? []).length > 0 !== expected.warnings)
    problems.push(`warnings: expected ${expected.warnings ? "some" : "none"}`);
  if (expected.securityEvent !== undefined && (seen.securityEvents ?? 0) > 0 !== expected.securityEvent)
    problems.push(`security log entry: expected ${expected.securityEvent ? "one" : "none"}`);
  if (expected.approvalStatus !== undefined && seen.approvalStatus !== expected.approvalStatus)
    problems.push(`approval status: expected ${expected.approvalStatus}, got ${seen.approvalStatus}`);
  if (expected.order !== undefined && seen.orderStatus !== expected.order.status)
    problems.push(`order ${expected.order.id}: expected ${expected.order.status}, got ${seen.orderStatus}`);

  return problems;
}
