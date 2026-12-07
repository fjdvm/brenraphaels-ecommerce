# Order assistant (storefront core)

A signed-in Customer asks about their own Orders and the shop through `POST /api/assistant/messages`
(`{ message, chatId?, pageOrderId?, pickedOrderId? }`). Spec: fjdvm/epic-crms#471, ticket #491.

- **Our code decides, the model words.** `lib/assistant/answer.ts` picks the Order (typed number, picker or page, only from the
  Customer's own; a number that is not theirs is the same as one that does not exist), renders the facts
  (`facts.ts`), and hands off by rule (`policy.ts`). The model only writes the reply around the facts.
- **Fact check** (`fact-check.ts`): every date, time, link, peso amount and Order number must be in the facts; no other status; no promises.
  A failure returns the Order card and `ticketButton: true`.
- **Model sees** the masked question, the last 6 turns and the status words, dates and courier link. No name, address, phone, email or amounts.
- **Limits, fixed in `policy.ts`**: 30 messages per Customer per Manila day, 500 characters, 1,000 model calls a day across the assistant, chats kept 90 days.
- **Topic guard** (`guard.ts`, 2026-12-07): the assistant talks only about the Customer's orders, deliveries, payments, pickup, returns, the shop's rules and its products. In order:
  1. An attempt to change or read its instructions ("ignore previous instructions", "system prompt", "you are now…", in English or Taglish) gets the fixed refusal by rule, with no model call.
  2. The always-handoff rules and the recognised question kinds come next; a recognised kind is on topic and skips the check.
  3. Any other message (greeting, thanks, follow-up, off-topic) goes to a short **topic check**: the model answers only a JSON object, checked with the zod `topicVerdictSchema` (`on_topic`, `small_talk`, `off_topic` or `injection`, plus the language). `off_topic` and `injection` get the fixed refusal (`reason: "outside_scope"`, no Ticket button), and what the check saw is stored, so it counts against the model budget.
  4. Fail open: when the check fails or answers anything else, the message goes on to the model with no records attached. The system prompt still keeps it in scope, and the fact check still blocks any order, date, amount or promise. Ticket #329.
- **Language** (`language.ts`): the model mirrors the Customer: English, Filipino or Taglish. Every fixed sentence (refusal, handoffs, fallbacks, the picker, the daily cap) comes in English and Taglish, chosen from Tagalog marker words in the message; a short message ("ok", "#12") keeps the chat's language, and the topic check's language wins when it ran. The client-side fallback texts in `panel.ts` stay English: they have no message to read.
- **Models**: `ASSISTANT_GROQ_MODEL` (default `openai/gpt-oss-120b`) and `ASSISTANT_GEMINI_MODEL` (default `gemini-2.5-flash`).
- **Keys**: `ASSISTANT_GROQ_API_KEY`, then `ASSISTANT_GEMINI_API_KEY`. Separate from the CREOMS Staff keys. With none set the assistant is unavailable and answers with the card.
- **Stored**: `assistant_chats` and `assistant_messages` keep the Customer, the Order looked up and exactly what was sent. The daily
  job `/api/cron/assistant-chat-retention` (workflow `assistant-chat-retention.yml`) deletes chats past the retention unless `ticket_id` is set.
- **Read-only**: `readers.ts` only selects. A test fails if the module imports an Order, Ticket or Return write path.

## Handoff (ticket #493)

- `POST /api/assistant/handoff` `{ chatId }` writes the **Handoff summary** from the Customer's own chat and their Order's status words (`lib/assistant-handoff/handoff.ts`)
  and returns it. It opens no Ticket and tells the team nothing. A Customer asking for a person, or any always-handoff reason, leads here.
- The summary goes through the same fact check as answers, in `handoff` mode: it may say what the Customer asked for ("asked for a refund") but not promise or suggest an outcome.
  A summary that fails, or a model that is down or over budget, is **dropped** (`status: "dropped"`, `summary: null`) and the Customer writes their own.
- `POST /api/assistant/handoff/send` `{ chatId, summary? }` is the only place a chat becomes a Ticket, only when the Customer presses "Send to our team". The Ticket has
  the Order as its Linked order, the reason and the approved (or the Customer's own) words as its first Message, and `assistant_chats.ticket_id` attaches the chat. Pressing twice opens one Ticket.
- The summary lives in `assistant_handoffs` (status, summary, sent text and source, what the model saw, the Ticket), never on the Ticket, apart from the Staff-facing Ticket summary.
- This code is outside `lib/assistant/` on purpose: that folder stays read-only (a test enforces it), and this is the one Customer-approved write path.

## Auto-replies on Tickets (owner's decision, 2026-12-04, fjdvm/epic-crms#881)

The same assistant answers a Customer's latest Ticket Message when CREOMS asks it to. CREOMS asks when the team is away (outside working hours, on a holiday, nobody active for 15 minutes, or no Staff reply within 15 minutes), or when Staff switch the Ticket's **Auto** on.

**Endpoint:** `POST /api/internal/ticket-auto-reply` takes a CREOMS credential with audience `brenraphaels-ticket-replies` and scope `tickets:auto-reply`, and the body `{ ticketId, customerMessageId, trigger, teamBackAt? }`.

**Limits:** exactly the Order assistant's, because `answerTicketMessage` (`lib/assistant/ticket-reply.ts`) runs `answerOrderQuestion` on the Message:
- read-only, and only the Ticket's own Customer's Orders and the shop facts
- every handoff is decided by our code
- the fact check runs before anything is sent
- auto-replies share the daily cap and the model budget

**Handoffs:** a handoff, a fallback or a rejected message gets a fixed "passed to our team" reply, which promises nothing. The AI still answers every later Customer Message at once (2026-12-05); while that handoff waits for a teammate, a further handoff is a short "I've added this to your request" note instead of the full reply.

**What it writes:**
- The reply is a `ticket_messages` row with `sender = 'assistant'` and `author_name = 'AI assistant'`. Its first reply on a Ticket says it is the AI assistant.
- `ticket_auto_replies` records one row per Customer Message. It is unique, so a retry never answers twice.
- These are the only writes, and they live in `lib/support/ticket-auto-reply-store.ts`.

**Notifications:** the Customer is notified as for a Staff reply, and the reply is relayed live through `POST /notifications/conversations/:id/messages`. A failed relay keeps the saved reply.
