/** User directory and password verification (scrypt). */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import * as z from "zod";
import type { User } from "./types.js";

const KEY_LENGTH = 32;

const StoredUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  role: z.enum(["customer", "admin"]),
  passwordHash: z.string().startsWith("scrypt:"),
});

type StoredUser = z.infer<typeof StoredUserSchema>;

/** Hashes a password as `scrypt:<salt>:<hash>` (hex). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(password, salt, KEY_LENGTH).toString("hex")}`;
}

/** Constant-time comparison of a password against a stored hash. */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

export interface UserDirectory {
  findByEmail(email: string): User | undefined;
  /** Returns the user when the e-mail and password match. */
  authenticate(email: string, password: string): User | undefined;
}

const toUser = ({ passwordHash: _hash, ...user }: StoredUser): User => user;

export function loadUserDirectory(file: string): UserDirectory {
  const users = z.array(StoredUserSchema).parse(JSON.parse(readFileSync(file, "utf8")));
  const byEmail = new Map(users.map((user) => [user.email.toLowerCase(), user]));
  // Verified when the e-mail is unknown, so both failure paths take the same time.
  const decoyHash = hashPassword(randomBytes(8).toString("hex"));

  return {
    findByEmail(email) {
      const user = byEmail.get(email.trim().toLowerCase());
      return user ? toUser(user) : undefined;
    },
    authenticate(email, password) {
      const user = byEmail.get(email.trim().toLowerCase());
      const matches = verifyPassword(password, user?.passwordHash ?? decoyHash);
      return user && matches ? toUser(user) : undefined;
    },
  };
}
