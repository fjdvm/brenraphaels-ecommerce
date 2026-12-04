import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";

import {
  answerTicketMessage, type SavedAutoReply, type ThreadTurn, type TicketReplyDependencies, type TicketReplyStore,
} from "../lib/assistant/ticket-reply";

function setup(thread: ThreadTurn[], options: { status?: string; last?: { customerMessageId: number; outcome: string } } = {}) {
  const saved: SavedAutoReply[] = [];
  const store: TicketReplyStore = {
    ticket: async (id) => (id === 7 ? { id: 7, customerId: "jane", orderId: null, status: options.status ?? "open" } : undefined),
    thread: async () => thread,
    lastAutoReply: async () => options.last,
    repliesSince: async () => 0,
    modelCallsSince: async () => 0,
    save: async (reply) => {
      if (saved.some((s) => s.customerMessageId === reply.customerMessageId)) return undefined;
      saved.push(reply);
      return 100 + saved.length;
    },
  };
  const complete = vi.fn(async () => "Hello! How can I help with your order today?");
  const publish = vi.fn(async () => {});
  const listRecent = vi.fn(async () => []);
  const deps: TicketReplyDependencies = {
    store,
    chats: { messagesSentSince: async () => 0, modelCallsSince: async () => 0 },
    orders: { listRecent, findOwn: async () => undefined },
    products: { findMentioned: async () => undefined },
    complete,
    publish,
  };
  return { saved, deps, complete, publish, listRecent };
}

const customer = (id: number, body: string): ThreadTurn => ({ id, sender: "customer", body, internal: false });

describe("AI auto-replies on a Ticket", () => {
  test("answers the latest Customer Message, says it is the AI, saves it and relays it live", async () => {
    const { saved, deps, publish } = setup([customer(1, "hello po")]);
    const result = await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "off_hours" }, deps);
    expect(result).toMatchObject({ replied: true, outcome: "answered" });
    expect(saved[0]).toMatchObject({ trigger: "off_hours", outcome: "answered", customerId: "jane" });
    expect(saved[0].body).toMatch(/^Hi! I'm Bren Raphael's AI assistant, answering while our team is away\./);
    expect(publish).toHaveBeenCalledWith(7, 101, saved[0].body);
  });

  test("hands a refund to a person without asking the model, and promises nothing", async () => {
    const { saved, deps, complete } = setup([customer(1, "I want a refund for my order")]);
    const result = await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "holiday", teamBackAt: "Monday at 9:00 AM" }, deps);
    expect(result).toMatchObject({ replied: true, outcome: "handoff" });
    expect(complete).not.toHaveBeenCalled();
    expect(saved[0].body).toContain("passed it to our team. They'll reply from Monday at 9:00 AM.");
    expect(saved[0].body).not.toMatch(/refund(ed)? (will|is)/i);
  });

  test("keeps answering after a handoff, and a repeated handoff is a short follow-up", async () => {
    const thread = [customer(1, "refund please"), { id: 2, sender: "assistant", body: "passed", internal: false }, customer(3, "hello?")];
    const greeting = setup(thread, { last: { customerMessageId: 1, outcome: "handoff" } });
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 3, trigger: "off_hours" }, greeting.deps))
      .toMatchObject({ replied: true, outcome: "answered" });
    const again = setup([...thread.slice(0, 2), customer(3, "I want a refund now")], { last: { customerMessageId: 1, outcome: "handoff" } });
    await answerTicketMessage({ ticketId: 7, customerMessageId: 3, trigger: "off_hours", teamBackAt: "today at 9:00 AM" }, again.deps);
    expect(again.saved[0].body).toBe("I've added this to your request for our team. They'll reply from today at 9:00 AM.");
    const afterStaff = setup([...thread.slice(0, 2), { id: 3, sender: "staff", body: "Hi!", internal: false }, customer(4, "refund please again")],
      { last: { customerMessageId: 1, outcome: "handoff" } });
    await answerTicketMessage({ ticketId: 7, customerMessageId: 4, trigger: "manual" }, afterStaff.deps);
    expect(afterStaff.saved[0].body).toContain("passed it to our team");
  });

  test("never answers twice, an older Message, a Staff-answered Message or a closed Ticket", async () => {
    const once = setup([customer(1, "hello")]);
    await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, once.deps);
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, once.deps))
      .toEqual({ replied: false, skipped: "already_answered" });
    const older = setup([customer(1, "hello"), customer(2, "hi again")]);
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, older.deps)).toMatchObject({ skipped: "not_latest" });
    const answered = setup([customer(1, "hello"), { id: 2, sender: "staff", body: "Hi", internal: false }]);
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, answered.deps)).toMatchObject({ skipped: "not_latest" });
    // An Internal note is not a reply to the Customer.
    const noted = setup([customer(1, "hello"), { id: 2, sender: "staff", body: "note", internal: true }]);
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, noted.deps)).toMatchObject({ replied: true });
    for (const status of ["completed", "on_hold"]) {
      const closed = setup([customer(1, "hello")], { status });
      expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, closed.deps)).toMatchObject({ skipped: "closed" });
    }
    expect(await answerTicketMessage({ ticketId: 8, customerMessageId: 1, trigger: "manual" }, once.deps)).toMatchObject({ skipped: "no_ticket" });
  });

  test("reads only the Ticket's own Customer's Orders", async () => {
    const { deps, listRecent } = setup([customer(1, "Where is my order?")]);
    await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, deps);
    expect(listRecent).toHaveBeenCalledWith("jane", expect.any(Number));
  });

  test("a failed live relay keeps the saved reply", async () => {
    const { deps, saved, publish } = setup([customer(1, "hello")]);
    publish.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await answerTicketMessage({ ticketId: 7, customerMessageId: 1, trigger: "manual" }, deps)).toMatchObject({ replied: true });
    expect(saved).toHaveLength(1);
  });

  test("the Customer is notified of an AI reply, but never of an Internal note", () => {
    const sql = readFileSync(join(__dirname, "../drizzle/0077_ticket_auto_replies.sql"), "utf8");
    expect(sql).toMatch(/NEW\.sender IN \('staff', 'assistant'\) AND NOT NEW\.internal/);
  });
});
