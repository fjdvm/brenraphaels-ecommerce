import { answerOrderQuestion, type AssistantReply } from "./answer";
import type { ChatStore, StoredTurn } from "./chat-store";
import type { Completer } from "./model";
import { historyTurns } from "./policy";
import type { OrderReader, ProductReader } from "./readers";

/**
 * AI auto-replies in Conversations (owner's decision, 2026-12-04, fjdvm/epic-crms#881). CREOMS decides *when* (the team
 * is away, or Staff switched the Ticket's Auto on); this decides *what*, with exactly the Order assistant's limits:
 * `answerOrderQuestion` reads only the Ticket's own Customer's Orders and the shop facts, our code decides every
 * handoff, and the fact check stands between the model and the Customer. Nothing here changes an Order, a Ticket's
 * status or a payment; the only writes are the reply Message and its record.
 */
export const autoReplyTriggers = ["manual", "off_hours", "holiday", "nobody_online", "no_reply"] as const;
export type AutoReplyTrigger = (typeof autoReplyTriggers)[number];

export const assistantAuthorName = "AI assistant";

export type TicketForReply = {
  id: number;
  customerId: string;
  orderId: number | null;
  status: string;
};

export type ThreadTurn = { id: number; sender: string; body: string; internal: boolean };

export type SavedAutoReply = {
  ticketId: number;
  customerMessageId: number;
  customerId: string;
  trigger: AutoReplyTrigger;
  outcome: AssistantReply["outcome"];
  reason: string | null;
  sentToModel: string | null;
  body: string;
};

export type TicketReplyStore = {
  ticket(ticketId: number): Promise<TicketForReply | undefined>;
  /** The Ticket's thread in id order, Internal notes included (they are filtered out here). */
  thread(ticketId: number): Promise<ThreadTurn[]>;
  /** The last auto-reply on the Ticket, if any. */
  lastAutoReply(ticketId: number): Promise<{ customerMessageId: number; outcome: string } | undefined>;
  /** Auto-replies made for this Customer since `since`; they count towards the assistant's daily cap. */
  repliesSince(customerId: string, since: Date): Promise<number>;
  /** Auto-replies that called the model since `since`; they count towards the assistant's daily budget. */
  modelCallsSince(since: Date): Promise<number>;
  /** Saves the reply Message and its record together; undefined when this Customer Message was already answered. */
  save(reply: SavedAutoReply): Promise<number | undefined>;
};

export type TicketReplyDependencies = {
  store: TicketReplyStore;
  /** The Order assistant's own chat store, so its cap and budget are shared with the storefront chat. */
  chats: Pick<ChatStore, "messagesSentSince" | "modelCallsSince">;
  orders: OrderReader;
  products: ProductReader;
  complete: Completer;
  /** Relays the saved reply to the Ticket's live room. Failures are logged by the caller, never undo the reply. */
  publish?: (ticketId: number, messageId: number, text: string) => Promise<void>;
  now?: Date;
};

export type TicketReplyInput = {
  ticketId: number;
  customerMessageId: number;
  trigger: AutoReplyTrigger;
  /** When the team is back, in the Customer's words, e.g. "Monday at 9:00 AM". Absent when Staff switched Auto on. */
  teamBackAt?: string;
};

export type TicketReplyResult =
  | { replied: true; messageId: number; outcome: AssistantReply["outcome"]; reason?: string }
  | { replied: false; skipped: "no_ticket" | "closed" | "not_latest" | "already_answered" };

const awayTriggers: AutoReplyTrigger[] = ["off_hours", "holiday", "nobody_online", "no_reply"];

function introFor(trigger: AutoReplyTrigger): string {
  return awayTriggers.includes(trigger)
    ? "Hi! I'm Bren Raphael's AI assistant, answering while our team is away."
    : "Hi! I'm Bren Raphael's AI assistant.";
}

function handoffText(teamBackAt?: string, repeat = false): string {
  const when = teamBackAt ? ` They'll reply from ${teamBackAt}.` : " They'll reply here as soon as they can.";
  // Already handed off and no teammate has replied yet: say so briefly instead of repeating the whole handoff.
  if (repeat) return `I've added this to your request for our team.${when}`;
  return `Thanks for your message. This one needs a teammate, so I've passed it to our team.${when}`;
}

/** The facts card as plain lines: a Ticket thread shows only text. */
function withCard(reply: AssistantReply): string {
  if (!reply.card || reply.card.lines.every((line) => reply.text.includes(line.value))) return reply.text;
  const lines = reply.card.lines.map((line) => `${line.label}: ${line.value}`).join("\n");
  return `${reply.text}\n\n${reply.card.title}\n${lines}`;
}

function wordsFor(reply: AssistantReply, teamBackAt?: string, handedOff = false): string {
  switch (reply.outcome) {
    case "answered":
      return withCard(reply);
    case "pick_order":
      return [
        "Which order do you mean? Reply with its number:",
        ...(reply.choices ?? []).map((choice) => `• ${choice.label}`),
      ].join("\n");
    default:
      // Handoffs, fallbacks and rejected messages: a person takes it from here, and nothing is promised.
      return handoffText(teamBackAt, handedOff);
  }
}

export async function answerTicketMessage(input: TicketReplyInput, deps: TicketReplyDependencies): Promise<TicketReplyResult> {
  const ticket = await deps.store.ticket(input.ticketId);
  if (!ticket) return { replied: false, skipped: "no_ticket" };
  if (ticket.status === "completed" || ticket.status === "on_hold") return { replied: false, skipped: "closed" };

  const thread = (await deps.store.thread(ticket.id)).filter((turn) => !turn.internal);
  const latest = thread.at(-1);
  // Only the Customer's latest Message is answered, and only while nobody has replied to it.
  if (!latest || latest.id !== input.customerMessageId || latest.sender !== "customer") {
    return { replied: false, skipped: "not_latest" };
  }

  const last = await deps.store.lastAutoReply(ticket.id);
  if (last?.customerMessageId === latest.id) return { replied: false, skipped: "already_answered" };
  // Every Customer Message gets an answer at once, even after a handoff (2026-12-05): the AI answers what it can, and
  // while a handoff still waits for a teammate it says briefly that the team has it.
  let handedOff = false;
  if (last && (last.outcome === "handoff" || last.outcome === "fallback")) {
    const lastHandoffAt = thread.findIndex((turn) => turn.id === last.customerMessageId);
    handedOff = !thread.slice(lastHandoffAt + 1).some((turn) => turn.sender === "staff");
  }

  const earlier = thread.slice(0, -1).slice(-historyTurns);
  let captured: StoredTurn | undefined;
  const chats: ChatStore = {
    chatFor: async () => ticket.id,
    recentTurns: async () => earlier.map((turn) => ({ sender: turn.sender === "customer" ? "customer" : "assistant", body: turn.body })),
    messagesSentSince: async (customerId, since) =>
      (await deps.chats.messagesSentSince(customerId, since)) + (await deps.store.repliesSince(customerId, since)),
    modelCallsSince: async (since) => (await deps.chats.modelCallsSince(since)) + (await deps.store.modelCallsSince(since)),
    save: async (_chatId, turns) => {
      captured = turns.find((turn) => turn.sender === "assistant");
    },
    deleteExpired: async () => 0,
  };

  const reply = await answerOrderQuestion(
    { customerId: ticket.customerId, message: latest.body, chatId: ticket.id, pageOrderId: ticket.orderId ?? undefined },
    { orders: deps.orders, products: deps.products, chats, complete: deps.complete, now: deps.now },
  );

  const firstAutoReply = !thread.some((turn) => turn.sender === "assistant");
  const words = wordsFor(reply, input.teamBackAt, handedOff);
  const body = firstAutoReply ? `${introFor(input.trigger)} ${words}` : words;
  const outcome = reply.outcome === "rejected" ? "handoff" : reply.outcome;

  const messageId = await deps.store.save({
    ticketId: ticket.id,
    customerMessageId: latest.id,
    customerId: ticket.customerId,
    trigger: input.trigger,
    outcome,
    reason: reply.reason ?? null,
    sentToModel: captured?.sentToModel ?? null,
    body,
  });
  if (messageId === undefined) return { replied: false, skipped: "already_answered" };

  if (deps.publish) {
    try {
      await deps.publish(ticket.id, messageId, body);
    } catch (error) {
      // Saved first: the open thread shows it on its next refetch.
      console.error(`The AI reply on Ticket ${ticket.id} could not be relayed live`, error);
    }
  }
  return { replied: true, messageId, outcome, ...(reply.reason ? { reason: reply.reason } : {}) };
}
