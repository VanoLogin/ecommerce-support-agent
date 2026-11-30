/** Helpers that keep personal data and oversized values out of the logs. */

/** `ivan@example.com` -> `i***@example.com`. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local[0]}***@${domain}`;
}

/** Shortens long text for log output. */
export function truncate(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
