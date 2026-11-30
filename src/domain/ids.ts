/** Short human-readable identifiers, e.g. APR-4F9A1C. */
import { randomBytes } from "node:crypto";

export type IdPrefix = "APR" | "TKT" | "RET";

export function newId(prefix: IdPrefix): string {
  return `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
}
