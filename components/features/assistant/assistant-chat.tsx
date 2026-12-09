"use client";

import { Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  cardOrderId, chipsFor, errorText, failureReply, handoffPrepareFailed, handoffReplySchema, replyFromBody, ticketHref,
  type Chip, type PanelCard, type PanelMessage, type PanelReply,
} from "@/lib/assistant/panel";
import { maxMessageLength } from "@/lib/assistant/policy";
import { cn } from "@/lib/utils";

import { HandoffCard, type HandoffPhase } from "./handoff-card";
import { trackedFetch } from "@/lib/loading-bar/store";
import { announceRateLimit, noticeFromResponse, type RateLimitNotice } from "@/lib/rate-limit/notice";
import { Spinner } from "@/components/ui/spinner";

const chipStyle = "border border-line px-3 py-1.5 text-xs tracking-[0.35px] text-primary hover:bg-lavender-soft rounded-full";

function OrderCard({ card }: { card: PanelCard }) {
  return (
    <div aria-label={card.title} className="ml-[42px] flex flex-col gap-3 border border-line bg-white p-4" role="group">
      <p className="font-serif text-lg leading-[1.35] text-primary">{card.title}</p>
      <dl className="flex flex-col gap-1.5 border-t border-line pt-3 text-xs tracking-[0.35px]">
        {card.lines.map((line) => (
          <div className="flex gap-2" key={line.label}>
            <dt className="w-[84px] shrink-0 text-muted">{line.label}</dt>
            <dd className="min-w-0 break-words text-ink">
              {/^https?:\/\//.test(line.value) ? (
                <a className="text-primary underline" href={line.value} rel="noreferrer" target="_blank">{line.value}</a>
              ) : (
                line.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The chat: Customer and assistant messages, the system-rendered Order card, the Order picker and the chips. */
export function AssistantChat({ pageOrderId }: { pageOrderId?: number }) {
  const [messages, setMessages] = useState<PanelMessage[]>([
    { id: 0, from: "assistant", text: "Hi! Ask me about your orders, payments or pickup." },
  ]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // While a per-minute or burst limit counts down, sending waits; the banner says how long.
  const [pauseSeconds, setPauseSeconds] = useState<number>();
  const paused = pauseSeconds !== undefined;
  useEffect(() => {
    if (pauseSeconds === undefined) return;
    const wake = window.setTimeout(() => setPauseSeconds(undefined), pauseSeconds * 1000);
    return () => window.clearTimeout(wake);
  }, [pauseSeconds]);
  function noticeLimit(notice: RateLimitNotice | null | undefined) {
    if (!notice) return;
    announceRateLimit(notice);
    if (notice.retryAfter) setPauseSeconds(notice.retryAfter);
  }
  const [handoff, setHandoff] = useState<HandoffPhase>();
  const [handoffError, setHandoffError] = useState<string>();
  const chatId = useRef<number | undefined>(undefined);
  const [chatIdState, setChatIdState] = useState<number>();
  const nextId = useRef(1);
  // "Check another order" stops the Order page from deciding which Order is meant.
  const [pageOrder, setPageOrderState] = useState(pageOrderId);
  const pageOrderRef = useRef(pageOrderId);
  const setPageOrder = (value: number | undefined) => {
    pageOrderRef.current = value;
    setPageOrderState(value);
  };

  const lastCard = [...messages].reverse().find((message) => message.from === "assistant" && message.card);
  const card = lastCard?.from === "assistant" ? lastCard.card : undefined;
  const orderId = cardOrderId(card) ?? pageOrder;

  async function send(text: string, pickedOrderId?: number) {
    const message = text.trim();
    if (!message || busy || paused) return;
    const id = nextId.current++;
    setMessages((current) => [...current, { id, from: "customer", text: message, status: "sending" }]);
    setDraft("");
    setBusy(true);
    let reply: PanelReply;
    try {
      const response = await trackedFetch("/api/assistant/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, chatId: chatId.current, pageOrderId: pageOrderRef.current, pickedOrderId }),
      });
      if (response.status === 429) {
        // The banner says which limit was hit; the chat keeps its usual fallback with the Ticket button.
        noticeLimit(await noticeFromResponse(response));
        reply = failureReply();
      } else {
        // Checked, not trusted: a refused message comes back as a reply too, and anything malformed shows the fallback.
        reply = replyFromBody(response.status, await response.json().catch(() => undefined));
      }
      noticeLimit(reply.rateLimit);
    } catch {
      reply = failureReply();
    }
    if (reply.chatId) {
      chatId.current = reply.chatId;
      setChatIdState(reply.chatId);
    }
    setMessages((current) => [
      ...current.map((entry) => (entry.id === id && entry.from === "customer" ? { ...entry, status: "sent" as const } : entry)),
      { id: nextId.current++, from: "assistant", text: reply.text, card: reply.card, choices: reply.choices, ticketButton: reply.ticketButton },
    ]);
    setBusy(false);
  }

  /** "Talk to a teammate": writes the summary and shows it. Nothing is sent to the team yet. */
  async function startHandoff(orderForTicket?: number) {
    // No chat yet means nothing to summarise: go to the normal Ticket form.
    if (!chatId.current) {
      window.location.assign(ticketHref(orderForTicket));
      return;
    }
    setHandoffError(undefined);
    setHandoff({ kind: "preparing" });
    try {
      const response = await trackedFetch("/api/assistant/handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chatId: chatId.current }),
      });
      if (response.status === 429) noticeLimit(await noticeFromResponse(response));
      const body: unknown = await response.json().catch(() => undefined);
      const parsed = response.ok ? handoffReplySchema.safeParse(body) : undefined;
      if (!parsed?.success) {
        setHandoff(undefined);
        setHandoffError(errorText(response.status, body, handoffPrepareFailed));
        return;
      }
      const draft = parsed.data;
      noticeLimit(draft.rateLimit);
      setHandoff(draft.status === "sent" && draft.ticketId ? { kind: "sent", ticketId: draft.ticketId } : { kind: "review", draft });
    } catch {
      setHandoff(undefined);
      setHandoffError(handoffPrepareFailed);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send(draft);
  }

  function runChip(chip: Chip) {
    if (chip.kind === "ask") void send(chip.message);
    else if (chip.kind === "pick") {
      setPageOrder(undefined);
      void send("Which of my orders can you check?");
    } else if (chip.kind === "local") {
      setMessages((current) => [
        ...current,
        { id: nextId.current++, from: "customer", text: chip.question, status: "sent" },
        { id: nextId.current++, from: "assistant", text: chip.answer },
      ]);
    }
  }

  return (
    <>
      <div aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4" role="log">
        {messages.map((message) =>
          message.from === "customer" ? (
            <div className="flex flex-col items-end gap-1" key={message.id}>
              <p className="max-w-[85%] bg-primary px-4 py-3 text-sm leading-[1.5] tracking-[0.35px] text-white">{message.text}</p>
              {message.status === "sending" ? <span className="inline-flex items-center gap-1 text-xs text-muted"><Spinner className="size-3" />sending...</span> : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3.5" key={message.id}>
              <div className="flex items-end gap-2.5">
                <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-lavender text-primary">
                  <Sparkles className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                    Order assistant
                    <span className="rounded-full bg-lavender px-2 py-0.5 text-[11px] font-normal text-primary">AI</span>
                  </span>
                  <p className="border border-line bg-white px-4 py-3 text-sm leading-[1.5] tracking-[0.35px] text-ink">{message.text}</p>
                </div>
              </div>
              {message.card ? <OrderCard card={message.card} /> : null}
              {message.choices?.length ? (
                <ul aria-label="Choose an order" className="ml-[42px] flex flex-col gap-2">
                  {message.choices.map((choice) => (
                    <li key={choice.id}>
                      <button
                        className="w-full border border-line bg-white px-4 py-2.5 text-left text-sm text-primary hover:bg-lavender-soft disabled:opacity-60"
                        disabled={busy}
                        onClick={() => {
                          setPageOrder(choice.id);
                          void send(`Order #${choice.id}`, choice.id);
                        }}
                        type="button"
                      >
                        {choice.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {message.ticketButton ? (
                <button
                  className={cn(chipStyle, "ml-[42px] self-start bg-primary text-white hover:bg-primary")}
                  disabled={busy || handoff?.kind === "preparing"}
                  onClick={() => void startHandoff(cardOrderId(message.card) ?? orderId)}
                  type="button"
                >
                  Talk to a teammate
                </button>
              ) : null}
            </div>
          ),
        )}
        {handoff && chatIdState ? (
          <HandoffCard
            chatId={chatIdState}
            key={handoff.kind === "review" ? `review-${handoff.draft.summary ?? "none"}` : handoff.kind}
            onCancel={() => setHandoff(undefined)}
            onSent={(ticketId) => setHandoff({ kind: "sent", ticketId })}
            phase={handoff}
          />
        ) : null}
        {handoffError ? <p className="ml-[42px] text-xs text-red-700" role="alert">{handoffError}</p> : null}
      </div>
      <div className="flex flex-col gap-2.5 border-t border-line bg-white px-4 pb-7 pt-3">
        <div className="flex flex-wrap gap-2">
          {chipsFor(orderId, card).map((chip) =>
            chip.kind === "link" && chip.label === "Talk to a person" && chatIdState ? (
              <button className={chipStyle} disabled={busy || handoff?.kind === "preparing"} key={chip.label} onClick={() => void startHandoff(orderId)} type="button">{chip.label}</button>
            ) : chip.kind === "link" ? (
              <Link className={chipStyle} href={chip.href} key={chip.label}>{chip.label}</Link>
            ) : (
              <button className={chipStyle} disabled={busy || paused} key={chip.kind === "pick" ? "pick" : chip.label} onClick={() => runChip(chip)} type="button">
                {chip.kind === "pick" ? "Check another order" : chip.label}
              </button>
            ),
          )}
        </div>
        <form className="flex items-center gap-2 bg-surface-soft py-1.5 pl-3.5 pr-1.5" onSubmit={onSubmit}>
          <input
            aria-label="Ask about an order"
            className="min-w-0 flex-1 bg-transparent text-sm tracking-[0.35px] text-ink outline-none placeholder:text-muted"
            maxLength={maxMessageLength}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Ask about an order…"
            value={draft}
          />
          <button aria-label="Send" className="flex size-9 items-center justify-center rounded-full bg-primary text-white disabled:opacity-50" disabled={busy || paused || !draft.trim()} type="submit">
            <Send aria-hidden className="size-4" />
          </button>
        </form>
      </div>
    </>
  );
}
