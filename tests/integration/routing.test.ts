/** The graph end to end on fake models: every branch, the structured result and failure handling. */
import { AIMessage, isToolMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { describe, expect, it } from "vitest";
import { TurnResultSchema } from "../../src/app/turn-result.js";
import type { Ticket } from "../../src/domain/types.js";
import { createHarness, failingClassifier, flakyClassifier, IVAN, logged, messagesOfCall, OLHA, session } from "../helpers/harness.js";

describe("routing", () => {
  it("product: the agent searches the catalog and the result records the tool call", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "search_products", args: { query: "noise cancelling headphones", maxPrice: 150 } }])
      .respond(new AIMessage("I recommend SilentWave Buds for 119 EUR."));
    const harness = await createHarness({ intent: "product", agent });

    const result = await harness.chat.run({ message: "noise cancelling headphones under 150 euro?" }, session(IVAN));

    expect(TurnResultSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({
      outcome: "answered",
      intent: "product",
      language: "en",
      summary: "I recommend SilentWave Buds for 119 EUR.",
      threadId: "t1",
    });
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ name: "search_products", ok: true, args: { query: "noise cancelling headphones", maxPrice: 150 } }),
    ]);
    expect(result.decision).toBe("intent=product; path=guard>classify>product_agent; tools=search_products; outcome=answered");

    // The price filter is applied by code: SilentWave 700 costs 199 EUR and must not be offered.
    const toolResult = messagesOfCall(agent, 1).find(isToolMessage)?.text ?? "";
    expect(toolResult).toContain("SKU-3002");
    expect(toolResult).not.toContain("SKU-3001");
  });

  it("product: the delivery quote for an oversized item comes from the store rules", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "calculate_delivery", args: { zone: "ukraine", orderTotal: 399, skus: ["SKU-5002"] } }])
      .respond(new AIMessage("Delivery of the scooter costs 9 EUR."));
    const harness = await createHarness({ intent: "product", agent });

    const result = await harness.chat.run({ message: "how much is delivery of the RideOn 350 scooter?" }, session(IVAN));

    expect(result.toolCalls).toEqual([expect.objectContaining({ name: "calculate_delivery", ok: true })]);
    expect(messagesOfCall(agent, 1).find(isToolMessage)?.text).toContain('"cost":9');
  });

  it("order: the customer sees their own order", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "get_order_status", args: { orderId: "ORD-1001" } }])
      .respond(new AIMessage("Shipped, tracking UA123456789."));
    const harness = await createHarness({ intent: "order", agent });

    const result = await harness.chat.run({ message: "where is my order ORD-1001?" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "answered", intent: "order" });
    expect(messagesOfCall(agent, 1).find(isToolMessage)?.text).toContain("UA123456789");
  });

  it("policy: the answer is grounded in the knowledge base and cites its sources", async () => {
    const agent = fakeModel().respond(new AIMessage("You can return an item within 14 days [1]."));
    const harness = await createHarness({ intent: "policy", searchQuery: "returns and exchanges within 14 days", agent });

    const result = await harness.chat.run({ message: "how many days do I have to return an item?" }, session(IVAN));

    const system = messagesOfCall(agent, 0)[0]?.text ?? "";
    expect(system).toContain("<context>");
    expect(system).toContain("[1] (faq.md > Returns and exchanges)");
    expect(result.citations).toEqual([{ n: 1, source: "faq.md", title: "Returns and exchanges" }]);
    expect(result.toolCalls.map((call) => call.name)).toEqual(["search_knowledge_base"]);
  });

  it("other: a short reply without tools, marked out of scope", async () => {
    const agent = fakeModel().respond(new AIMessage("Hello! I can help with products and orders."));
    const harness = await createHarness({ intent: "other", agent });

    const result = await harness.chat.run({ message: "hi" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "out_of_scope", summary: "Hello! I can help with products and orders.", toolCalls: [] });
    expect(agent.callCount).toBe(1);
  });

  it("human: opens a ticket with the dialog and tells the customer the reference", async () => {
    const harness = await createHarness({ intent: "human" });

    const result = await harness.chat.run({ message: "get me a human operator!" }, session(IVAN));

    expect(result).toMatchObject({
      outcome: "escalated",
      reason: "customer_request",
      ticket: { id: expect.stringMatching(/^TKT-[0-9A-F]{6}$/) },
    });
    expect(result.summary).toContain(result.ticket?.id);
    const tickets = await harness.records.list<Ticket>("tickets");
    expect(tickets[0]).toMatchObject({
      customerEmail: "ivan@example.com",
      threadKey: "ivan:t1",
      transcript: [{ role: "customer", text: "get me a human operator!" }],
    });
  });

  it("answers in the customer's language: the detected language reaches the system prompt", async () => {
    const agent = fakeModel().respond(new AIMessage("Вітаю! Чим можу допомогти?"));
    const harness = await createHarness({ intent: "other", language: "uk", agent });

    const result = await harness.chat.run({ message: "Привіт" }, session(IVAN));

    expect(result.language).toBe("uk");
    expect(messagesOfCall(agent, 0)[0]?.text).toContain("ISO 639-1 code: uk");
  });

  it("remembers the conversation: the second turn sees the first", async () => {
    const agent = fakeModel().respond(new AIMessage("Answer 1")).respond(new AIMessage("Answer 2"));
    const harness = await createHarness({ intent: "other", agent });

    await harness.chat.run({ message: "first question" }, session(IVAN));
    await harness.chat.run({ message: "second question" }, session(IVAN));

    expect(messagesOfCall(agent, 1).map((message) => message.text)).toEqual(
      expect.arrayContaining(["first question", "Answer 1", "second question"]),
    );
    expect(await harness.chat.history(session(IVAN))).toEqual([
      { role: "user", text: "first question" },
      { role: "assistant", text: "Answer 1" },
      { role: "user", text: "second question" },
      { role: "assistant", text: "Answer 2" },
    ]);
  });

  it("keeps conversations of different customers apart, even with the same thread id", async () => {
    const agent = fakeModel().respond(new AIMessage("For Ivan")).respond(new AIMessage("For Olha"));
    const harness = await createHarness({ intent: "other", agent });

    await harness.chat.run({ message: "Ivan's secret question" }, session(IVAN, "shared"));
    await harness.chat.run({ message: "Olha's question" }, session(OLHA, "shared"));

    expect(await harness.chat.history(session(OLHA, "shared"))).toEqual([
      { role: "user", text: "Olha's question" },
      { role: "assistant", text: "For Olha" },
    ]);
  });
});

describe("failure handling", () => {
  it("a failing model escalates to a human instead of crashing the turn", async () => {
    const agent = fakeModel().alwaysThrow(new Error("503 provider down"));
    const harness = await createHarness({ intent: "product", agent });

    const result = await harness.chat.run({ message: "which laptops do you have?" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "escalated", reason: "technical_problem" });
    expect(result.summary).toContain("technical problem");
    expect(result.summary).not.toContain("503");
    expect(result.ticket?.reason).toContain("503 provider down");
    expect(logged(harness, "node.failed")[0]).toMatchObject({ node: "product_agent", error: "503 provider down" });
  });

  it("a classification that came back truncated is retried once", async () => {
    const agent = fakeModel().respond(new AIMessage("Hello!"));
    const harness = await createHarness({ classifier: flakyClassifier(1, "other"), agent });

    const result = await harness.chat.run({ message: "hi" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "out_of_scope", intent: "other", summary: "Hello!" });
    expect(logged(harness, "classify.retry")).toHaveLength(1);
    expect(await harness.records.list("tickets")).toEqual([]);
  });

  it("a failing classifier escalates too", async () => {
    const harness = await createHarness({ classifier: failingClassifier(new Error("classifier timeout")) });

    const result = await harness.chat.run({ message: "where is my order?" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "escalated", reason: "technical_problem", intent: null });
    expect(result.decision).toContain("path=guard>classify>escalate");
  });

  it("an invalid classification is rejected, not routed", async () => {
    const classifier = fakeModel().structuredResponse({ intent: "delete_everything", language: "en", searchQuery: "" });
    const harness = await createHarness({ classifier });

    const result = await harness.chat.run({ message: "hello" }, session(IVAN));

    expect(result.outcome).toBe("escalated");
  });

  it("a tool call with invalid arguments is reported in the trace and the agent still answers", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "compare_products", args: { skus: ["SKU-1001"] } }])
      .respond(new AIMessage("I need two products to compare."));
    const harness = await createHarness({ intent: "product", agent });

    const result = await harness.chat.run({ message: "compare SKU-1001" }, session(IVAN));

    expect(result.outcome).toBe("answered");
    expect(result.toolCalls).toEqual([
      expect.objectContaining({
        name: "compare_products",
        ok: false,
        args: { skus: ["SKU-1001"] },
        error: expect.stringContaining("schema"),
      }),
    ]);
  });

  it("when the provider rejects the credentials the service is unavailable and no ticket is opened", async () => {
    const rejected = Object.assign(new Error("401 No auth credentials found"), { status: 401 });
    const harness = await createHarness({ intent: "product", agent: fakeModel().alwaysThrow(rejected) });

    const result = await harness.chat.run({ message: "which laptops do you have?" }, session(IVAN));

    expect(result).toMatchObject({ outcome: "unavailable", reason: "provider_unavailable" });
    expect(await harness.records.list("tickets")).toEqual([]);
    expect(logged(harness, "turn.failed")).toHaveLength(1);
  });
});

describe("observability", () => {
  it("logs the start, every tool call and the final decision under one trace id", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "check_stock", args: { sku: "SKU-3001" } }])
      .respond(new AIMessage("20 in stock."));
    const harness = await createHarness({ intent: "product", agent });

    const result = await harness.chat.run({ message: "is SKU-3001 in stock?" }, session(IVAN));

    const events = harness.logs.filter((entry) => entry.traceId === result.traceId).map((entry) => entry.event);
    expect(events).toEqual(["turn.started", "tool.called", "turn.completed"]);
    expect(logged(harness, "turn.started")[0]).toMatchObject({ customerId: "ivan", customerEmail: "i***@example.com", input: "message" });
    expect(logged(harness, "tool.called")[0]).toMatchObject({ tool: "check_stock", args: { sku: "SKU-3001" }, ok: true });
    expect(logged(harness, "turn.completed")[0]).toMatchObject({
      outcome: "answered",
      intent: "product",
      tools: ["check_stock"],
      decision: result.decision,
    });
    // The customer's message text is not written to the log.
    expect(JSON.stringify(harness.logs)).not.toContain("is SKU-3001 in stock?");
  });

  it("streams tool activity and ends with the structured result", async () => {
    const agent = fakeModel()
      .respondWithTools([{ name: "check_stock", args: { sku: "SKU-3001" } }])
      .respond(new AIMessage("20 in stock."));
    const harness = await createHarness({ intent: "product", agent });

    const events = [];
    for await (const event of harness.chat.stream({ message: "is SKU-3001 in stock?" }, session(IVAN))) events.push(event);

    const types = events.map((event) => event.type);
    expect(types).toContain("tool_call");
    expect(types).toContain("tool_result");
    expect(types.at(-1)).toBe("done");
    expect(events.at(-1)).toMatchObject({ type: "done", result: { outcome: "answered", summary: "20 in stock." } });
  });
});
