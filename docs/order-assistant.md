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
- **Small talk and scope**: a message that is none of the recognised kinds (greeting, thanks, follow-up, off-topic) is not handed off. It goes to the model with no records attached; the system prompt keeps it to orders, payments, delivery, pickup, returns, shop rules and products, and the fact check still blocks any order, date, amount or promise. Ticket #329.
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
