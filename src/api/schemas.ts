/** Request body schemas. Input is validated at the edge of the system. */
import * as z from "zod";
import { settings } from "../config/settings.js";

export const LoginBody = z.object({
  email: z.email(),
  password: z.string().min(1).max(200),
});

export const ThreadId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "threadId may contain letters, digits, '-' and '_' (max 64)");

export const ChatBody = z
  .object({
    threadId: ThreadId.optional(),
    message: z.string().trim().min(1, "message must not be empty").max(settings.limits.messageMaxChars).optional(),
    confirm: z.boolean().optional(),
  })
  .refine((body) => (body.message === undefined) !== (body.confirm === undefined), { message: "Send either `message` or `confirm`" })
  .refine((body) => body.confirm === undefined || body.threadId !== undefined, { message: "`confirm` requires `threadId`" });

export const DecisionBody = z.object({
  approved: z.boolean(),
  comment: z.string().trim().max(500).optional(),
});

/** Flattens validation issues into readable strings. */
export function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
}
