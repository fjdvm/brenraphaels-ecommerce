/** Pure rules of the Order assistant panel: what the reply shows and which chips offer. Chips only navigate or ask. */

import { z } from "zod";

const rateLimitNoticeSchema = z.object({
  scope: z.enum(["burst", "ai_minute", "ai_daily", "ai_unavailable"]),
  retryAfter: z.number().optional(),
  resetsAt: z.string().optional(),
});

const panelCardSchema = z.object({ title: z.string(), lines: z.array(z.object({ label: z.string(), value: z.string() })) });
const panelChoiceSchema = z.object({ id: z.number().int().positive(), label: z.string() });

/** What `POST /api/assistant/messages` returns. The panel checks every reply against this before showing it. */
export const panelReplySchema = z.object({
  chatId: z.number().int().positive().optional(),
  outcome: z.enum(["answered", "handoff", "fallback", "pick_order", "rejected"]),
  text: z.string().min(1),
  card: panelCardSchema.optional(),
  choices: z.array(panelChoiceSchema).optional(),
  ticketButton: z.boolean(),
  /** A limit shaped this reply: the banner shows it. */
  rateLimit: rateLimitNoticeSchema.optional(),
});

export type PanelCard = z.infer<typeof panelCardSchema>;
export type PanelChoice = z.infer<typeof panelChoiceSchema>;
export type PanelReply = z.infer<typeof panelReplySchema>;

export type PanelMessage =
  | { id: number; from: "customer"; text: string; status: "sending" | "sent" | "failed" }
  | { id: number; from: "assistant"; text: string; card?: PanelCard; choices?: PanelChoice[]; ticketButton?: boolean };

export type Chip =
  | { kind: "link"; label: string; href: string }
  | { kind: "ask"; label: string; message: string }
  | { kind: "local"; label: string; question: string; answer: string }
  | { kind: "pick" };

export const fallbackReplyText = "I can't answer that right now. A teammate can help; press “Talk to a teammate”.";

/** The order number shown on a card titled "Order #12", if the reply carries an Order card. */
export function cardOrderId(card?: PanelCard): number | undefined {
  const match = card?.title.match(/^Order #(\d+)$/);
  return match ? Number(match[1]) : undefined;
}

/** True when the card says the Customer still has to pay online. */
export function needsOnlinePayment(card?: PanelCard): boolean {
  const payment = card?.lines.find((line) => line.label === "Payment")?.value ?? "";
  return /waiting for your online payment/.test(payment);
}

export function ticketHref(orderId?: number): string {
  return orderId ? `/support/new?order=${orderId}` : "/support/new";
}

/** The chips under the composer. "Change to pickup" is left out: no such flow exists yet. */
export function chipsFor(orderId: number | undefined, card: PanelCard | undefined): Chip[] {
  const chips: Chip[] = [];
  if (orderId && needsOnlinePayment(card)) chips.push({ kind: "link", label: "Pay now", href: `/profile/orders?order=${orderId}` });
  chips.push({ kind: "pick" });
  chips.push({ kind: "link", label: "Talk to a person", href: ticketHref(orderId) });
  return chips;
}

/** What a failed request shows: the same as a model failure, so the Customer always has the Ticket button. */
export function failureReply(): PanelReply {
  return { outcome: "fallback", text: fallbackReplyText, ticketButton: true };
}

/** What `POST /api/assistant/handoff` returns: the Handoff summary shown to the Customer before anything is sent. */
export const handoffReplySchema = z.object({
  status: z.enum(["drafted", "dropped", "sent"]),
  summary: z.string().nullable(),
  reason: z.string(),
  orderId: z.number().int().positive().nullable(),
  ticketId: z.number().int().positive().nullable(),
  note: z.string().optional(),
  rateLimit: rateLimitNoticeSchema.optional(),
});
export type HandoffReply = z.infer<typeof handoffReplySchema>;

/** What `POST /api/assistant/handoff/send` returns when the Ticket is open. */
export const handoffSentSchema = z.object({ ticketId: z.number().int().positive() });

/**
 * The `error` sentence a route sent for something the Customer can act on (a 4xx: sign in, a note too long, a chat that is
 * gone), else `fallback`. A 429 carries a code for the banner, and a 5xx says nothing more useful than our own words.
 */
export function errorText(status: number | undefined, body: unknown, fallback: string): string {
  if (status === undefined || status < 400 || status >= 500 || status === 429) return fallback;
  const parsed = z.object({ error: z.string().min(1).max(500) }).safeParse(body);
  return parsed.success ? parsed.data.error : fallback;
}

/**
 * What the panel shows for any response, whatever its status: a well-formed reply as it is (a refused message comes back
 * as one), a route's `error` sentence with the Ticket button, otherwise the usual failure reply.
 */
export function replyFromBody(status: number | undefined, body: unknown): PanelReply {
  const parsed = panelReplySchema.safeParse(body);
  if (parsed.success) return parsed.data;
  const failure = failureReply();
  return { ...failure, text: errorText(status, body, failure.text) };
}

/** The plain reason shown when preparing or sending the Handoff fails. */
export const handoffPrepareFailed = "We couldn't prepare your note. Please try again, or write a few words for our team.";
export const handoffSendFailed = "We couldn't send your note. Nothing was sent. Please try again.";
