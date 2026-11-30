/** Session tokens (signed JWT) and the middleware that requires them. */
import type { MiddlewareHandler } from "hono";
import { sign, verify } from "hono/jwt";
import { settings } from "../../config/settings.js";
import type { UserDirectory } from "../../domain/customers.js";
import type { Role, User } from "../../domain/types.js";
import type { AppEnv } from "../context.js";

const ALGORITHM = "HS256";

export function issueToken(user: User, secret: string): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + settings.auth.tokenTtlSeconds;
  return sign({ sub: user.id, email: user.email, role: user.role, exp: expiresAt }, secret, ALGORITHM);
}

/** Resolves a bearer token to a known user; undefined when it is missing, invalid or expired. */
async function authenticate(header: string | undefined, secret: string, users: UserDirectory): Promise<User | undefined> {
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return undefined;
  try {
    const payload = await verify(token, secret, ALGORITHM);
    return typeof payload.email === "string" ? users.findByEmail(payload.email) : undefined;
  } catch {
    return undefined;
  }
}

/** Rejects requests without a valid session; optionally requires a role. */
export function requireUser(options: { secret: string; users: UserDirectory; role?: Role }): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await authenticate(c.req.header("authorization"), options.secret, options.users);
    if (!user) return c.json({ error: "unauthorized" }, 401);
    if (options.role && user.role !== options.role) return c.json({ error: "forbidden" }, 403);
    c.set("user", user);
    await next();
  };
}
