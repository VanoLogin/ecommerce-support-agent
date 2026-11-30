/** End-to-end over HTTP: sign-in, chat, the approval workflow, streaming and the unavailable mode. */
import { AIMessage, isToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { describe, expect, it } from "vitest";
import { TurnResultSchema } from "../../src/app/turn-result.js";
import { createHarness, logged, messagesOfCall, scriptedClassifier } from "../helpers/harness.js";
import { call, createTestApp, login, parseEvents } from "../helpers/http.js";

const ADMIN = ["admin@login-net.example", "admin123"] as const;

describe("authentication", () => {
  it("signs in with e-mail and password and identifies the user", async () => {
    const app = createTestApp(await createHarness());

    const signedIn = await call(app, "POST", "/auth/login", { body: { email: "olha@example.com", password: "olha123" } });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user).toEqual({ id: "olha", name: "Olha Shevchenko", email: "olha@example.com", role: "customer" });

    const me = await call(app, "GET", "/auth/me", { token: signedIn.body.token });
    expect(me.body.user.id).toBe("olha");
  });

  it("rejects wrong credentials and malformed sign-in requests", async () => {
    const harness = await createHarness();
    const app = createTestApp(harness);

    expect((await call(app, "POST", "/auth/login", { body: { email: "olha@example.com", password: "wrong" } })).status).toBe(401);
    expect((await call(app, "POST", "/auth/login", { body: { email: "nobody@example.com", password: "olha123" } })).status).toBe(401);
    expect((await call(app, "POST", "/auth/login", { body: { email: "not-an-email", password: "x" } })).status).toBe(400);
    expect((await call(app, "POST", "/auth/login", { raw: "{broken" })).status).toBe(400);
    expect(logged(harness, "auth.login_failed")).toHaveLength(2);
  });

  it("requires a valid session for the chat and the administrator role for the admin API", async () => {
    const app = createTestApp(await createHarness());
    const customer = await login(app, "ivan@example.com", "ivan123");
    const admin = await login(app, ...ADMIN);

    expect((await call(app, "POST", "/chat", { body: { message: "hi" } })).status).toBe(401);
    expect((await call(app, "POST", "/chat", { token: "not.a.token", body: { message: "hi" } })).status).toBe(401);
    expect((await call(app, "GET", "/admin/api/approvals")).status).toBe(401);
    expect((await call(app, "GET", "/admin/api/approvals", { token: customer })).status).toBe(403);
    expect((await call(app, "POST", "/chat", { token: admin, body: { message: "hi" } })).status).toBe(403);
    expect((await call(app, "GET", "/admin/api/approvals", { token: admin })).status).toBe(200);
  });
});

describe("chat API", () => {
  it("returns the structured result and keeps the thread", async () => {
    const agent = fakeModel().respond(new AIMessage("Hello!")).respond(new AIMessage("Hello again!"));
    const app = createTestApp(await createHarness({ intent: "other", agent }));
    const token = await login(app, "ivan@example.com", "ivan123");

    const first = await call(app, "POST", "/chat", { token, body: { message: "hi" } });
    expect(first.status).toBe(200);
    expect(TurnResultSchema.safeParse(first.body).success).toBe(true);
    expect(first.body).toMatchObject({ outcome: "out_of_scope", summary: "Hello!" });

    await call(app, "POST", "/chat", { token, body: { threadId: first.body.threadId, message: "hi again" } });
    const history = await call(app, "GET", `/chat/history/${first.body.threadId}`, { token });
    expect(history.body.messages.map((message: { text: string }) => message.text)).toEqual(["hi", "Hello!", "hi again", "Hello again!"]);
  });

  it("rejects invalid input with a description of the problem", async () => {
    const app = createTestApp(await createHarness());
    const token = await login(app, "ivan@example.com", "ivan123");

    const cases = [
      { body: {} },
      { body: { message: "   " } },
      { body: { message: "a".repeat(2001) } },
      { body: { message: "hi", confirm: true, threadId: "t" } },
      { body: { confirm: true } },
      { body: { message: "hi", threadId: "../etc/passwd" } },
      { raw: "not json" },
    ];
    for (const options of cases) {
      const response = await call(app, "POST", "/chat", { token, ...options });
      expect(response.status, JSON.stringify(options)).toBe(400);
      expect(response.body).toMatchObject({ error: "invalid_request", details: expect.any(Array) });
    }
  });

  it("rejects oversized bodies and malformed thread ids", async () => {
    const app = createTestApp(await createHarness());
    const token = await login(app, "ivan@example.com", "ivan123");

    const huge = await call(app, "POST", "/chat", { token, raw: JSON.stringify({ message: "a".repeat(64 * 1024) }) });
    expect(huge).toMatchObject({ status: 413, body: { error: "payload_too_large" } });
    expect((await call(app, "GET", "/chat/history/bad%20id!", { token })).status).toBe(400);
  });

  it("does not let one customer read another customer's conversation", async () => {
    const agent = fakeModel().respond(new AIMessage("For Ivan only"));
    const app = createTestApp(await createHarness({ intent: "other", agent }));
    const ivan = await login(app, "ivan@example.com", "ivan123");
    const olha = await login(app, "olha@example.com", "olha123");

    await call(app, "POST", "/chat", { token: ivan, body: { threadId: "shared-id", message: "my private question" } });

    expect((await call(app, "GET", "/chat/history/shared-id", { token: olha })).body).toEqual({ messages: [] });
    expect((await call(app, "GET", "/chat/history/shared-id", { token: ivan })).body.messages).toHaveLength(2);
  });

  it("streams events and finishes with the structured result", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "check_stock", args: { sku: "SKU-3001" } }])
      .respond(new AIMessage("20 in stock."));
    const app = createTestApp(await createHarness({ intent: "product", agent }));
    const token = await login(app, "ivan@example.com", "ivan123");

    const { response } = await call(app, "POST", "/chat/stream", { token, body: { threadId: "s1", message: "is SKU-3001 in stock?" } });
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const events = parseEvents(await response.text());
    expect(events[0]).toEqual({ event: "start", data: { threadId: "s1" } });
    expect(events.map((event) => event.event)).toEqual(expect.arrayContaining(["tool_call", "tool_result", "token", "done"]));
    const done = events.at(-1);
    expect(done?.event).toBe("done");
    expect(TurnResultSchema.safeParse(done?.data.result).success).toBe(true);
    expect(done?.data.result).toMatchObject({
      outcome: "answered",
      summary: "20 in stock.",
      toolCalls: [{ name: "check_stock", ok: true }],
    });
  });
});

describe("approval workflow", () => {
  it("cancellation: the customer asks and confirms, the administrator approves, the order is cancelled", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "get_order_status", args: { orderId: "ORD-1003" } }])
      .respond(new AIMessage("Order ORD-1003 is cancelled."));
    const harness = await createHarness({ classifier: scriptedClassifier(["cancel", "order"]).model, agent });
    const app = createTestApp(harness);
    const olha = await login(app, "olha@example.com", "olha123");
    const admin = await login(app, ...ADMIN);

    // 1. The customer asks; nothing is filed until they confirm.
    const asked = await call(app, "POST", "/chat", { token: olha, body: { threadId: "web-1", message: "Please cancel order ORD-1003" } });
    expect(asked.body).toMatchObject({ outcome: "needs_confirmation", confirmation: { type: "cancel_order", orderId: "ORD-1003" } });
    expect((await call(app, "GET", "/admin/api/approvals", { token: admin })).body.approvals).toEqual([]);

    // 2. The customer confirms; the request waits for the administrator and the order is untouched.
    const filed = await call(app, "POST", "/chat", { token: olha, body: { threadId: "web-1", confirm: true } });
    expect(filed.body).toMatchObject({ outcome: "pending_approval", approval: { status: "pending", orderId: "ORD-1003" } });
    const approvalId: string = filed.body.approval.id;
    expect((await harness.domain.orders.find("ORD-1003"))?.status).toBe("processing");

    // 3. The administrator sees the request; the customer cannot decide it.
    const pending = await call(app, "GET", "/admin/api/approvals?status=pending", { token: admin });
    expect(pending.body.approvals).toEqual([
      expect.objectContaining({ id: approvalId, customerEmail: "olha@example.com", reason: "Please cancel order ORD-1003" }),
    ]);
    expect((await call(app, "POST", `/admin/api/approvals/${approvalId}/decision`, { token: olha, body: { approved: true } })).status).toBe(
      403,
    );
    expect((await harness.domain.orders.find("ORD-1003"))?.status).toBe("processing");

    // 4. The administrator approves; code cancels the order.
    const decided = await call(app, "POST", `/admin/api/approvals/${approvalId}/decision`, {
      token: admin,
      body: { approved: true, comment: "ok" },
    });
    expect(decided.status).toBe(200);
    expect(decided.body.approval).toMatchObject({ status: "approved", decidedBy: "admin", resultNote: "Order ORD-1003 cancelled." });
    expect((await harness.domain.orders.find("ORD-1003"))?.status).toBe("cancelled");

    // 5. The customer is told in the same conversation and sees the new state everywhere.
    const history = await call(app, "GET", "/chat/history/web-1", { token: olha });
    expect(history.body.messages.at(-1)).toMatchObject({ role: "assistant", text: expect.stringContaining(`${approvalId} was approved`) });
    expect((await call(app, "GET", "/chat/requests", { token: olha })).body.requests).toEqual([
      expect.objectContaining({ id: approvalId, status: "approved" }),
    ]);

    await call(app, "POST", "/chat", { token: olha, body: { threadId: "web-1", message: "what is the status of ORD-1003?" } });
    expect(messagesOfCall(agent, 1).find(isToolMessage)?.text).toContain('"status":"cancelled"');

    // 6. A decision is final.
    expect(
      (await call(app, "POST", `/admin/api/approvals/${approvalId}/decision`, { token: admin, body: { approved: false } })).status,
    ).toBe(409);
    expect((await call(app, "POST", "/admin/api/approvals/APR-000000/decision", { token: admin, body: { approved: true } })).status).toBe(
      404,
    );
    expect(
      (await call(app, "POST", `/admin/api/approvals/${approvalId}/decision`, { token: admin, body: { approved: "yes" } })).status,
    ).toBe(400);

    expect(logged(harness, "approval.decided")).toEqual([
      expect.objectContaining({ approvalId, status: "approved", decidedBy: "admin", orderId: "ORD-1003" }),
    ]);
  });

  it("return: a rejection with a comment reaches the customer and changes nothing", async () => {
    const harness = await createHarness({ intent: "return" });
    const app = createTestApp(harness);
    const ivan = await login(app, "ivan@example.com", "ivan123");
    const admin = await login(app, ...ADMIN);

    await call(app, "POST", "/chat", {
      token: ivan,
      body: { threadId: "r1", message: "I want to return ORD-1002, the keys are too loud" },
    });
    const filed = await call(app, "POST", "/chat", { token: ivan, body: { threadId: "r1", confirm: true } });
    const approvalId: string = filed.body.approval.id;

    const decided = await call(app, "POST", `/admin/api/approvals/${approvalId}/decision`, {
      token: admin,
      body: { approved: false, comment: "The 14-day window has passed" },
    });
    expect(decided.body.approval).toMatchObject({ status: "rejected", comment: "The 14-day window has passed" });

    const history = await call(app, "GET", "/chat/history/r1", { token: ivan });
    expect(history.body.messages.at(-1).text).toContain("was declined");
    expect(history.body.messages.at(-1).text).toContain("The 14-day window has passed");
    expect(await harness.records.list("returns")).toEqual([]);
  });

  it("lists tickets opened for human operators", async () => {
    const harness = await createHarness({ intent: "human" });
    const app = createTestApp(harness);
    const ivan = await login(app, "ivan@example.com", "ivan123");
    const admin = await login(app, ...ADMIN);

    const escalated = await call(app, "POST", "/chat", { token: ivan, body: { message: "I want to talk to a person" } });

    const tickets = await call(app, "GET", "/admin/api/tickets", { token: admin });
    expect(tickets.body.tickets).toEqual([expect.objectContaining({ id: escalated.body.ticket.id, customerEmail: "ivan@example.com" })]);
    expect((await call(app, "GET", "/admin/api/approvals?status=unknown", { token: admin })).status).toBe(400);
  });
});

describe("service availability", () => {
  it("reports itself healthy when the assistant is ready", async () => {
    const app = createTestApp(await createHarness());
    expect(await call(app, "GET", "/health")).toMatchObject({ status: 200, body: { ok: true, available: true, vectorStore: "memory" } });
  });

  it("tells clients the assistant is unavailable when it cannot run, e.g. without an API key", async () => {
    const harness = await createHarness();
    const app = createTestApp(harness, { chat: null, status: { available: false, reason: "missing_api_key" } });
    const token = await login(app, "ivan@example.com", "ivan123");

    expect(await call(app, "GET", "/health")).toMatchObject({
      status: 503,
      body: { ok: false, available: false, reason: "missing_api_key" },
    });
    for (const path of ["/chat", "/chat/stream"]) {
      const response = await call(app, "POST", path, { token, body: { message: "hi" } });
      expect(response).toMatchObject({
        status: 503,
        body: { outcome: "unavailable", reason: "missing_api_key", summary: expect.stringContaining("temporarily unavailable") },
      });
    }
    expect((await call(app, "GET", "/chat/history/t1", { token })).status).toBe(503);
  });

  it("answers 503 when the model provider rejects the credentials during a turn", async () => {
    const rejected = Object.assign(new Error("401 Unauthorized"), { status: 401 });
    const app = createTestApp(await createHarness({ intent: "other", agent: fakeModel().alwaysThrow(rejected) }));
    const token = await login(app, "ivan@example.com", "ivan123");

    const response = await call(app, "POST", "/chat", { token, body: { message: "hi" } });

    expect(response).toMatchObject({ status: 503, body: { outcome: "unavailable", reason: "provider_unavailable" } });
  });
});

describe("pages and static files", () => {
  it("serves the chat and admin pages with a restrictive content security policy", async () => {
    const app = createTestApp(await createHarness());

    const chat = await call(app, "GET", "/");
    expect(chat.status).toBe(200);
    expect(chat.body).toContain("LOGiN_net support assistant");
    expect(chat.response.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect((await call(app, "GET", "/admin")).body).toContain("LOGiN_net administration");
  });

  it("serves only known asset files", async () => {
    const app = createTestApp(await createHarness());

    const script = await call(app, "GET", "/assets/chat.js");
    expect(script.status).toBe(200);
    expect(script.response.headers.get("content-type")).toContain("text/javascript");
    expect((await call(app, "GET", "/assets/styles.css")).status).toBe(200);
    expect((await call(app, "GET", "/assets/missing.js")).status).toBe(404);
    expect((await call(app, "GET", "/assets/..%2F..%2Fpackage.json")).status).toBe(404);
    expect((await call(app, "GET", "/nothing-here")).status).toBe(404);
  });
});
