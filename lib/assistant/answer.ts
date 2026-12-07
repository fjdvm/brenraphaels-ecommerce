import type { HitResult } from "../rate-limit/limiter";
import { cleanChatText, cleanModelOutput } from "../validators/sanitize";
import type { RateLimitNotice } from "../rate-limit/notice";
import { startOfShopDay, type ChatStore, type StoredTurn } from "./chat-store";
import { factCheck } from "./fact-check";
import { formatWhen, orderCard, orderFactsText, shopFact, type AssistantOrder, type Card } from "./facts";
import { classifyTopic, injectionPattern, refusalTexts } from "./guard";
import { languageOf, say, type Bilingual, type ChatLanguage } from "./language";
import { assistantSystemPrompt, type Completer, type ModelMessage } from "./model";
import {
  dailyMessageCap, dailyModelBudget, handoffReasonFor, historyTurns, maskContact, maxMessageLength, orderKinds, pickerSize,
  questionKindOf, typedOrderNumber, type HandoffReason, type QuestionKind,
} from "./policy";
import type { OrderReader, ProductReader } from "./readers";

export type OrderChoice = { id: number; label: string };

export type AssistantReply = {
  /** Absent only when the message was rejected before anything was stored. */
  chatId?: number;
  outcome: "answered" | "handoff" | "fallback" | "pick_order" | "rejected";
  reason?: HandoffReason | "daily_cap" | "ai_minute" | "model_unavailable" | "model_budget" | RejectionReason | "unknown_detail";
  /** `outside_scope` (a HandoffReason) also marks a refused off-topic message or an attempt to change the instructions. */
  /** What the Customer reads: the model's words around the facts, or a fixed sentence. */
  text: string;
  /** The facts, written by our code from the records. */
  card?: Card;
  /** The Orders to pick from when the Customer has several and did not say which. */
  choices?: OrderChoice[];
  /** Show "Talk to a teammate": the way to a Ticket with the Handoff summary. */
  ticketButton: boolean;
  /** Set when a limit shaped this reply, so the chat shows the rate-limit banner. The reply itself still helps. */
  rateLimit?: RateLimitNotice;
};

export type AssistantInput = {
  customerId: string;
  message: string;
  chatId?: number;
  /** The Order page the chat was opened from. */
  pageOrderId?: number;
  /** The Order the Customer chose in the picker. */
  pickedOrderId?: number;
};

export type AssistantDependencies = {
  orders: OrderReader;
  products: ProductReader;
  chats: ChatStore;
  /** Counts one model call against the Customer's per-minute limit. Absent where no per-minute limit applies. */
  aiMinute?: () => Promise<HitResult>;
  complete: Completer;
  now?: Date;
};

// Every fixed sentence comes in English and Taglish, in the Customer's language (Filipino gets the Taglish one).
const handoffText: Bilingual = {
  english: "I can't help with this one, but a teammate can. Press “Talk to a teammate” and we will pick it up.",
  taglish: "Hindi ko po ito masasagot, pero matutulungan kayo ng teammate namin. Pindutin lang po ang “Talk to a teammate” at aasikasuhin namin.",
};
const noOrderText: Bilingual = {
  english: "I couldn't find that order on your account. Choose one of your orders, or talk to a teammate.",
  taglish: "Hindi ko po makita ang order na 'yan sa account ninyo. Pumili po kayo ng isa sa mga order ninyo, o kausapin ang teammate namin.",
};
const fallbackText: Bilingual = {
  english: "I can't answer that right now. Here is what I can see, and a teammate can help with the rest.",
  taglish: "Hindi ko po ito masagot ngayon. Ito po ang nakikita ko, at matutulungan kayo ng teammate namin sa iba pa.",
};
const generalFacts = "No order or shop records are attached to this message. Do not state anything about a specific order, date, amount or delivery.";
const capText: Bilingual = {
  english: "You've reached today's limit of messages to the assistant. Here is what I can see, and a teammate can help from here.",
  taglish: "Naabot n'yo na po ang limit ng messages sa assistant para sa araw na ito. Ito po ang nakikita ko, at teammate na po namin ang tutulong mula rito.",
};
const pickText: Bilingual = { english: "Which order do you mean?", taglish: "Aling order po ang tinutukoy ninyo?" };
const unknownDetailText: Bilingual = {
  english: "I don't know that. It isn't in the product's listed details, so a teammate can help.",
  taglish: "Hindi ko po alam 'yan. Wala po ito sa nakalistang detalye ng product, kaya teammate na po namin ang tutulong.",
};
const emptyText: Bilingual = { english: "Type your question first.", taglish: "I-type n'yo muna po ang tanong ninyo." };
const tooLongText = (limit: number): Bilingual => ({
  english: `Please keep your message under ${limit} characters.`,
  taglish: `Paki-ikli po ang message, hanggang ${limit} characters lang.`,
});
const invalidCharactersText: Bilingual = {
  english: "Please send your message again without hidden or special characters.",
  taglish: "Paki-send po ulit ang message nang walang hidden o special characters.",
};

/** Why a message was turned away before anything was stored. */
export type RejectionReason = "empty" | "too_long" | "invalid_characters";

/** The reply to a message turned away before anything was stored or sent, in the Customer's language. */
export function rejectedReply(reason: RejectionReason, message: string): AssistantReply {
  const texts = reason === "empty" ? emptyText : reason === "too_long" ? tooLongText(maxMessageLength) : invalidCharactersText;
  // An empty message has no language to follow, so it stays English.
  const text = reason === "empty" ? texts.english : say(texts, languageOf(message));
  return { outcome: "rejected", reason, text, ticketButton: false };
}

const handoffTexts: Partial<Record<HandoffReason, Bilingual>> = {
  damaged_or_spoiled: {
    english: "I'm sorry about that. A teammate needs to look into it, so please press “Talk to a teammate” and share a photo there.",
    taglish: "Pasensya na po talaga. Kailangan itong tingnan ng teammate namin, kaya pindutin po ang “Talk to a teammate” at mag-send ng photo doon.",
  },
  food_safety: {
    english: "Your health matters. Please stop eating the product and press “Talk to a teammate” right away so a person can follow up.",
    taglish: "Mahalaga po ang kalusugan ninyo. Huwag n'yo na po munang kainin ang product at pindutin agad ang “Talk to a teammate” para may taong mag-follow up.",
  },
  person_requested: {
    english: "Of course. Press “Talk to a teammate” and a person will take over.",
    taglish: "Sige po. Pindutin lang po ang “Talk to a teammate” at isang tao na po ang tutulong sa inyo.",
  },
  no_matching_order: noOrderText,
};

function orderLabel(order: AssistantOrder): string {
  return `Order #${order.id} · ${order.status} · ${formatWhen(order.createdAt)}`;
}

/**
 * Answers one Customer message about their own Orders and the shop. Our code picks the Order (only ever from the
 * Customer's own), renders the facts and decides every handoff; the model only words the reply around the facts,
 * and a fact check against the records stands between it and the Customer. Nothing here can change an Order.
 */
export async function answerOrderQuestion(input: AssistantInput, deps: AssistantDependencies): Promise<AssistantReply> {
  const now = deps.now ?? new Date();
  // The route has already checked and cleaned the message; cleaning again keeps every other caller (Ticket auto-replies) as safe.
  const message = cleanChatText(input.message);
  if (message.length === 0) return rejectedReply("empty", message);
  if (message.length > maxMessageLength) return rejectedReply("too_long", message);

  const chatId = await deps.chats.chatFor(input.customerId, input.chatId);
  const history = await deps.chats.recentTurns(chatId, historyTurns);
  // Fixed sentences follow the Customer's language; a short "ok" or "#12" keeps the language of the chat so far.
  let language: ChatLanguage = languageOf(message, history.filter((turn) => turn.sender === "customer").map((turn) => turn.body));
  const words = (texts: Bilingual) => say(texts, language);
  const customerTurn: StoredTurn = { sender: "customer", body: message };

  /** True once the Customer's message is stored (it is, when it takes its place in the daily cap). */
  let customerSaved = false;

  async function finish(reply: Omit<AssistantReply, "chatId">, extra: { orderId?: number; sentToModel?: string } = {}): Promise<AssistantReply> {
    await deps.chats.save(chatId, [
      ...(customerSaved ? [] : [customerTurn]),
      { sender: "assistant", body: reply.text, outcome: reply.outcome === "rejected" ? "fallback" : reply.outcome, reason: reply.reason ?? null, orderId: extra.orderId, sentToModel: extra.sentToModel },
    ]);
    return { ...reply, chatId };
  }

  /** The Customer's own Order named by the typed number, the picker or the page; undefined for any id that is not theirs. */
  async function requestedOrder(): Promise<{ asked: boolean; order?: AssistantOrder }> {
    const id = typedOrderNumber(message) ?? input.pickedOrderId ?? input.pageOrderId;
    if (id === undefined) return { asked: false };
    return { asked: true, order: await deps.orders.findOwn(input.customerId, id) };
  }

  // The daily cap holds before anything else, even the handoffs, so the cost stays bounded. Where the store can, the
  // message takes its place in the cap in one locked step, so parallel messages can't pass it.
  const shopDay = startOfShopDay(now);
  const withinCap = deps.chats.claimMessage
    ? (customerSaved = await deps.chats.claimMessage(chatId, input.customerId, shopDay, dailyMessageCap, customerTurn))
    : (await deps.chats.messagesSentSince(input.customerId, shopDay)) < dailyMessageCap;
  if (!withinCap) {
    const { order } = await requestedOrder();
    const resetsAt = new Date(shopDay.getTime() + 24 * 60 * 60 * 1000).toISOString();
    return finish({
      outcome: "fallback", reason: "daily_cap", text: words(capText), card: order ? orderCard(order, now) : undefined, ticketButton: true,
      rateLimit: { scope: "ai_daily", resetsAt },
    }, { orderId: order?.id });
  }

  // An attempt to change or read the assistant's instructions is refused by rule, before anything else reads the message.
  if (injectionPattern.test(message)) {
    return finish({ outcome: "answered", reason: "outside_scope", text: words(refusalTexts), ticketButton: false });
  }

  const handoff = handoffReasonFor(message);
  // A handoff remembers the Customer's own Order the chat was about, so the Ticket can link it.
  if (handoff) {
    const { order } = await requestedOrder();
    return finish({ outcome: "handoff", reason: handoff, text: words(handoffTexts[handoff] ?? handoffText), ticketButton: true }, { orderId: order?.id });
  }

  const kind = questionKindOf(message);

  if (kind === "product") {
    const product = await deps.products.findMentioned(message);
    const wanted = /ingredient|sangkap/i.test(message) ? /ingredient/i : /storage|shelf|keep|ref|tumatagal|how long|katagal|best before|expir/i.test(message) ? /storage|shelf/i : undefined;
    const sections = product && wanted ? product.sections.filter((section) => wanted.test(section.heading)) : [];
    if (!product || sections.length === 0) {
      return finish({ outcome: "answered", reason: "unknown_detail", text: words(unknownDetailText), ticketButton: true });
    }
    const card: Card = { title: product.name, lines: sections.map((section) => ({ label: section.heading, value: section.lines.join("; ") })) };
    return finish({ outcome: "answered", text: card.lines.map((line) => `${line.label}: ${line.value}`).join(" "), card, ticketButton: false });
  }

  let order: AssistantOrder | undefined;
  let card: Card | undefined;
  let factsText: string;
  if (!kind) {
    // Small talk, follow-ups and anything that is not one of the recognised kinds: the topic check below refuses what is
    // off topic; the rest goes to the model with no records attached, so the fact check holds it to stating no order,
    // date, amount or promise.
    factsText = generalFacts;
  } else if ((orderKinds as readonly QuestionKind[]).includes(kind)) {
    const requested = await requestedOrder();
    if (requested.asked) {
      order = requested.order;
    } else {
      const recent = await deps.orders.listRecent(input.customerId, pickerSize);
      if (recent.length > 1) {
        return finish({
          outcome: "pick_order", text: words(pickText), choices: recent.map((recentOrder) => ({ id: recentOrder.id, label: orderLabel(recentOrder) })), ticketButton: false,
        });
      }
      order = recent[0];
    }
    // A number that is not theirs and one that does not exist take this same path.
    if (!order) return finish({ outcome: "handoff", reason: "no_matching_order", text: words(noOrderText), ticketButton: true });
    card = orderCard(order, now);
    factsText = orderFactsText(order, now);
  } else {
    factsText = shopFact(kind) ?? "";
    card = { title: "Shop information", lines: [{ label: kind === "delivery_fee" ? "Delivery fee" : kind === "shop_info" ? "Pickup" : "Shop rules", value: factsText }] };
  }

  const fallback = (reason: "model_unavailable" | "model_budget" | "ai_minute", rateLimit?: RateLimitNotice): Promise<AssistantReply> =>
    finish({ outcome: "fallback", reason, text: words(fallbackText), card, ticketButton: true, rateLimit }, { orderId: order?.id });

  if ((await deps.chats.modelCallsSince(shopDay)) >= dailyModelBudget) return fallback("model_budget", { scope: "ai_unavailable" });
  // Only messages that reach the model count against the per-minute limit; the facts and the ticket button still show.
  const minute = await deps.aiMinute?.();
  if (minute && !minute.allowed) return fallback("ai_minute", { scope: "ai_minute", retryAfter: minute.retryAfterSec });

  if (!kind) {
    const check = await classifyTopic(message, history, deps.complete);
    if (check.verdict !== "unknown") language = check.language === "english" ? "english" : "taglish";
    if (check.verdict === "off_topic" || check.verdict === "injection") {
      // A fixed refusal, no model words; what the topic check saw is stored, so the refusal counts against the model budget.
      return finish({ outcome: "answered", reason: "outside_scope", text: words(refusalTexts), ticketButton: false }, { sentToModel: check.sentToModel });
    }
  }

  const modelMessages: ModelMessage[] = [
    { role: "system", content: assistantSystemPrompt },
    ...history.map((turn): ModelMessage => ({ role: turn.sender === "customer" ? "user" : "assistant", content: maskContact(turn.body) })),
    { role: "user", content: `FACTS:\n${factsText}\n\nQUESTION: ${maskContact(message)}` },
  ];
  const sentToModel = JSON.stringify(modelMessages);

  let answer: string;
  try {
    // Cleaned before the fact check, so the check reads exactly what the Customer will.
    answer = cleanModelOutput(await deps.complete(modelMessages));
  } catch {
    // Nothing was sent when no model could be reached, so nothing is recorded as sent.
    return fallback("model_unavailable");
  }

  const problem = factCheck(answer, { text: factsText, orderId: order?.id, status: order?.status });
  if (problem) {
    return finish({ outcome: "fallback", reason: "fact_check_failed", text: words(fallbackText), card, ticketButton: true }, { orderId: order?.id, sentToModel });
  }
  return finish({ outcome: "answered", text: answer, card, ticketButton: false }, { orderId: order?.id, sentToModel });
}
