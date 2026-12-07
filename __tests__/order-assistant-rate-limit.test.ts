import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { answerOrderQuestion, type AssistantDependencies } from "../lib/assistant/answer";
import { createChatStore } from "../lib/assistant/chat-store";
import type { Completer } from "../lib/assistant/model";
import { dailyMessageCap, dailyModelBudget } from "../lib/assistant/policy";
import { createOrderReader, createProductReader } from "../lib/assistant/readers";
import { createHandoffStore, prepareHandoff } from "../lib/assistant-handoff/handoff";
import { assistantChats, assistantMessages, customers, orders } from "../lib/db/schema";
import type { HitResult } from "../lib/rate-limit/limiter";
import { uniqueContactNumber } from "./helpers/contact-number";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: ReturnType<typeof drizzle>;
const now = new Date("2026-11-17T06:00:00Z"); // 14:00 in Manila

const person = (id: string, first: string) => ({
  id, firstName: first, lastName: "Cruz", fullName: `${first} Cruz`, email: `${id}@example.com`, contactNumber: uniqueContactNumber(), marketingOptIn: false,
});

async function order(customerId: string) {
  const [row] = await db.insert(orders).values({
    customerId, fulfillmentMethod: "delivery", paymentMethod: "cash-on-delivery", status: "confirmed", subtotalInCentavos: 123_400, deliveryFeeInCentavos: 15_000,
  }).returning({ id: orders.id });
  return row.id;
}

const model = () => vi.fn<Completer>(async () => "Your order is confirmed.");
const allowed: HitResult = { allowed: true, count: 1, retryAfterSec: 0 };
const blocked: HitResult = { allowed: false, count: 6, retryAfterSec: 42 };

function deps(complete: Completer, aiMinute?: () => Promise<HitResult>): AssistantDependencies {
  return { orders: createOrderReader(db), products: createProductReader(db), chats: createChatStore(db), complete, now, aiMinute };
}

async function fillToday(customerId: string, count: number) {
  const [chat] = await db.insert(assistantChats).values({ customerId, createdAt: new Date("2026-11-17T01:00:00Z") }).returning();
  await db.insert(assistantMessages).values(Array.from({ length: count }, () => ({
    chatId: chat.id, sender: "customer", body: "hi", createdAt: new Date("2026-11-17T01:00:00Z"),
  })));
}

beforeEach(async () => {
  client = await createTestDatabase();
  db = drizzle(client);
  await db.insert(customers).values([person("jane", "Jane"), person("john", "John")]);
});

afterEach(async () => {
  await client.close();
});

describe("the assistant's per-minute limit", () => {
  test("over the limit, the model is not called but the card and the ticket button still show, with the banner notice", async () => {
    const id = await order("jane");
    const complete = model();
    const reply = await answerOrderQuestion({ customerId: "jane", message: "Where is my order?", pageOrderId: id }, deps(complete, async () => blocked));
    expect(reply).toMatchObject({ outcome: "fallback", reason: "ai_minute", ticketButton: true, rateLimit: { scope: "ai_minute", retryAfter: 42 } });
    expect(reply.card?.title).toBe(`Order #${id}`);
    expect(complete).not.toHaveBeenCalled();
  });

  test("answers that need no model never count against it", async () => {
    const aiMinute = vi.fn(async () => allowed);
    await answerOrderQuestion({ customerId: "jane", message: "I want a refund" }, deps(model(), aiMinute));
    expect(aiMinute).not.toHaveBeenCalled();
  });

  test("within the limit the answer is normal and has no notice", async () => {
    const id = await order("jane");
    const reply = await answerOrderQuestion({ customerId: "jane", message: "Where is my order?", pageOrderId: id }, deps(model(), async () => allowed));
    expect(reply.outcome).toBe("answered");
    expect(reply.rateLimit).toBeUndefined();
  });
});

describe("the daily cap", () => {
  test("its reply carries a notice that resets at the next Manila midnight", async () => {
    await fillToday("jane", dailyMessageCap);
    const reply = await answerOrderQuestion({ customerId: "jane", message: "Where is my order?" }, deps(model()));
    expect(reply).toMatchObject({ reason: "daily_cap", rateLimit: { scope: "ai_daily", resetsAt: "2026-11-17T16:00:00.000Z" } });
  });

  test("parallel messages at the edge of the cap never pass it", async () => {
    await fillToday("jane", dailyMessageCap - 2);
    const replies = await Promise.all(Array.from({ length: 5 }, () =>
      answerOrderQuestion({ customerId: "jane", message: "hello there" }, deps(model()))));
    expect(replies.filter((reply) => reply.reason === "daily_cap")).toHaveLength(3);
  });

  test("a message is stored once, whether it was within the cap or not", async () => {
    const id = await order("jane");
    const reply = await answerOrderQuestion({ customerId: "jane", message: "Where is my order?", pageOrderId: id }, deps(model()));
    const stored = await db.select().from(assistantMessages).where(eq(assistantMessages.chatId, reply.chatId!));
    expect(stored.map((row) => row.sender)).toEqual(["customer", "assistant"]);
  });
});

describe("the model budget", () => {
  test("when the whole assistant is out of budget, the reply says the assistant is busy", async () => {
    const id = await order("jane");
    const [chat] = await db.insert(assistantChats).values({ customerId: "john" }).returning();
    await db.insert(assistantMessages).values(Array.from({ length: dailyModelBudget }, () => ({
      chatId: chat.id, sender: "assistant", body: "x", sentToModel: "[]", createdAt: new Date("2026-11-17T01:00:00Z"),
    })));
    const reply = await answerOrderQuestion({ customerId: "jane", message: "Where is my order?", pageOrderId: id }, deps(model()));
    expect(reply).toMatchObject({ reason: "model_budget", ticketButton: true, rateLimit: { scope: "ai_unavailable" } });
  });
});

describe("the handoff summary", () => {
  test("over the per-minute limit, no summary is written but the Customer can still write their own note", async () => {
    const id = await order("jane");
    const chat = await answerOrderQuestion({ customerId: "jane", message: "I want a refund for my order", pageOrderId: id }, deps(model()));
    const complete = model();
    const draft = await prepareHandoff({ customerId: "jane", chatId: chat.chatId! }, {
      orders: createOrderReader(db), chats: createChatStore(db), handoffs: createHandoffStore(db), complete, now, aiMinute: async () => blocked,
    });
    expect(draft).toMatchObject({ status: "dropped", summary: null, rateLimit: { scope: "ai_minute", retryAfter: 42 } });
    expect(draft.note).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
  });
});
