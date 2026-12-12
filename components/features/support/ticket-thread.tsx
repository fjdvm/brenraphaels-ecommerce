"use client";

import { Paperclip, SendHorizontal, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  PhotoViewer,
  type PhotoViewerItem,
} from "@/components/ui/photo-viewer";
import { CharacterCount } from "@/components/ui/character-count";
import { LinkedText } from "@/components/ui/linked-text";
import { AssistantSummaryCard } from "./assistant-summary-card";
import { MessageAttachment } from "./message-attachment";
import { connectLive } from "./live-socket";
import { sendMessage } from "@/app/(site)/(protected)/support/actions";
import {
  formatClock,
  formatDayAndClock,
} from "@/lib/notifications/relative-time";
import type { TicketAssistantSummary } from "@/lib/assistant-handoff/ticket-summary";
import type { TicketMessage } from "@/lib/support/tickets";
import type { ConnectLive, LiveConnection } from "@/lib/support/live";
import { validateTicketAttachment } from "@/lib/support/ticket-attachment";
import { parseReplyBody } from "@/lib/support/ticket-message";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

type OptimisticMessage = TicketMessage & {
  pending?: boolean;
  previewUrl?: string;
};

const quickReplies = [
  "Thank you!",
  "When will it be ready?",
  "Can I change to pickup?",
];

const reconnectMilliseconds = 3_000;

/** A Message the Customer has just sent from this tab, kept until the saved thread holds it. */
type Outgoing = {
  key: number;
  body: string;
  at: Date;
  /** The saved Message's id once the server confirms; null while it is still being saved. */
  savedId: number | null;
  /** The local preview of the attached image, shown while it uploads. */
  previewUrl?: string;
};

/**
 * Renders a Ticket's thread, appends Customer Messages before the server responds, and shows Staff replies
 * and Messages sent from the Customer's other tabs live. The saved thread is the source of truth: live
 * Messages are matched to it by id, and a relay that fails loses nothing.
 */
export function TicketThread({
  ticketId,
  createdAt,
  completed = false,
  messages: savedMessages,
  assistantSummary,
  connect = connectLive,
}: {
  ticketId: number;
  createdAt: Date;
  completed?: boolean;
  messages: TicketMessage[];
  /** Set when the Ticket was opened from the Order assistant. */
  assistantSummary?: TicketAssistantSummary;
  connect?: ConnectLive;
}) {
  const router = useRouter();
  const [liveMessages, setLiveMessages] = useState<TicketMessage[]>([]);
  const messages = useMemo(() => {
    const savedIds = new Set(savedMessages.map((saved) => saved.id));
    return [
      ...savedMessages,
      ...liveMessages
        .filter((live) => !savedIds.has(live.id))
        .sort((a, b) => a.id - b.id),
    ];
  }, [savedMessages, liveMessages]);

  const line = useRef<LiveConnection | null>(null);
  const refresh = useRef(router.refresh);
  useEffect(() => {
    refresh.current = router.refresh;
  });

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wasDown = false;

    const open = () => {
      line.current = connect(ticketId, {
        // Anything relayed while the line was down is gone, so a reconnect reloads the saved thread.
        onOpen: () => {
          if (wasDown) refresh.current();
          wasDown = false;
        },
        onEvent: (event) => {
          if (event.type !== "message") return;
          const id = Number(event.id);
          if (!Number.isInteger(id)) return;
          const live: TicketMessage = {
            id,
            sender:
              event.from.role === "Staff"
                ? "staff"
                : event.from.role === "Assistant"
                  ? "assistant"
                  : "customer",
            body: event.text,
            attachmentPathname: null,
            fileId: null,
            createdAt: new Date(event.sentAt),
          };
          setLiveMessages((current) =>
            current.some((existing) => existing.id === live.id)
              ? current
              : [...current, live],
          );
          // The header status and the Close/Reopen control come from the saved Ticket.
          refresh.current();
        },
        onClose: () => {
          line.current = null;
          wasDown = true;
          if (!stopped) retry = setTimeout(open, reconnectMilliseconds);
        },
      });
    };

    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      line.current?.close();
      line.current = null;
    };
  }, [ticketId, connect]);

  const formRef = useRef<HTMLFormElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<string>();
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState<{ file: File; url: string }>();
  const image = picked?.file;
  const imagePreview = picked?.url;
  const [viewing, setViewing] = useState<number | null>(null);
  /** Attachments that turned out to be a video or a document, so the photo viewer skips them. */
  const [notImages, setNotImages] = useState<ReadonlySet<number>>(new Set());
  const picker = useRef<HTMLInputElement>(null);
  // The preview address is made when the file is picked, not in an effect, so it survives Strict Mode remounts.
  const setImage = (file: File | undefined) =>
    setPicked((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return file ? { file, url: URL.createObjectURL(file) } : undefined;
    });
  /** Messages sent from this tab: shown the moment they leave the box, "sending…" until the server saves them. */
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const counter = useRef(0);
  /** The Messages still being saved, chained so they reach the server in the order they were sent. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  // Saves finish after later renders, so the text they put back is checked against the box as it is now.
  const draftNow = useRef(draft);
  draftNow.current = draft;

  const optimisticMessages = useMemo<OptimisticMessage[]>(() => {
    const known = new Set(messages.map((entry) => entry.id));
    return [
      ...messages,
      ...outgoing
        .filter((entry) => entry.savedId === null || !known.has(entry.savedId))
        .map(
          (entry): OptimisticMessage => ({
            id: entry.savedId ?? -entry.key,
            sender: "customer",
            body: entry.body,
            attachmentPathname: null,
            fileId: null,
            createdAt: entry.at,
            pending: entry.savedId === null,
            previewUrl: entry.previewUrl,
          }),
        ),
    ];
  }, [messages, outgoing]);

  // Once the saved thread holds a Message, its local copy (and its preview address) is let go.
  useEffect(() => {
    const known = new Set(messages.map((entry) => entry.id));
    const done = outgoing.filter(
      (entry) => entry.savedId !== null && known.has(entry.savedId),
    );
    if (done.length === 0) return;
    for (const entry of done)
      if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    setOutgoing((current) => current.filter((entry) => !done.includes(entry)));
  }, [messages, outgoing]);

  // Keep the newest Message in view as the thread grows.
  useEffect(() => {
    const thread = threadRef.current;
    if (thread) thread.scrollTop = thread.scrollHeight;
  }, [optimisticMessages.length]);

  async function submit(formData: FormData) {
    // The picked file is the source of truth; the file input is reset by the form after every submit.
    if (image) formData.set("attachment", image);
    // With a picture the words are optional.
    const parsed = parseReplyBody(formData.get("body"), image !== undefined);
    if (!parsed.success) {
      setMessage(parsed.error.issues[0]?.message);
      return;
    }

    const attachment = formData.get("attachment");
    const hasAttachment =
      attachment instanceof File &&
      (attachment.size > 0 || attachment.name !== "");
    if (hasAttachment) {
      try {
        validateTicketAttachment(attachment);
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : "We couldn't use that image.",
        );
        return;
      }
    }

    setMessage(undefined);
    // Sending is instant: the Message shows at once, the box is empty and free for the next one, and the
    // Messages are saved behind the scenes one after another. A refused Message is taken back with the reason.
    const key = ++counter.current;
    const sentText = parsed.data.body;
    const sentImage = hasAttachment ? image : undefined;
    setOutgoing((current) => [
      ...current,
      {
        key,
        body: sentText,
        at: new Date(),
        savedId: null,
        previewUrl: sentImage ? imagePreview : undefined,
      },
    ]);
    setDraft("");
    // The preview address now belongs to the Message in the thread, so it is not revoked here.
    setPicked(undefined);
    if (picker.current) picker.current.value = "";

    queue.current = queue.current.then(async () => {
      let state: Awaited<ReturnType<typeof sendMessage>>;
      try {
        state = await sendMessage(ticketId, {}, formData);
      } catch (error) {
        console.error("Message could not be sent", error);
        state = { message: "We couldn't send your message. Please try again." };
      }

      if (!state.sent || state.messageId === undefined) {
        setOutgoing((current) => {
          const gone = current.find((entry) => entry.key === key);
          if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
          return current.filter((entry) => entry.key !== key);
        });
        setMessage(
          state.fieldErrors?.body?.[0] ??
            state.fieldErrors?.attachment?.[0] ??
            state.message ??
            "We couldn't send your message. Please try again.",
        );
        // The words and the image come back, unless something new has been started in the box since.
        if (!draftNow.current) setDraft(sentText);
        if (sentImage)
          setPicked(
            (current) =>
              current ?? { file: sentImage, url: URL.createObjectURL(sentImage) },
          );
        return;
      }

      const savedId = state.messageId;
      setOutgoing((current) =>
        current.map((entry) => (entry.key === key ? { ...entry, savedId } : entry)),
      );
      // Saved first; a line that is down loses nothing, the Staff member sees it on reload.
      try {
        line.current?.send({
          type: "message",
          id: String(savedId),
          text: sentText,
        });
      } catch (error) {
        console.error("Message saved but could not be relayed live", error);
      }
      refresh.current();
    });
  }

  // Every image in the thread, in order, so a click opens the viewer on it and the arrows move between them.
  const imageOf = (entry: OptimisticMessage) =>
    entry.previewUrl ??
    (entry.attachmentPathname || entry.fileId
      ? `/api/support/attachments/${entry.id}`
      : undefined);
  const viewerItems: PhotoViewerItem[] = optimisticMessages.flatMap((entry) => {
    const src = imageOf(entry);
    if (!src || notImages.has(entry.id)) return [];
    const who =
      entry.sender === "customer"
        ? "You"
        : entry.sender === "assistant"
          ? "AI assistant"
          : "Customer Care";
    return [
      {
        key: `message-${entry.id}`,
        caption: `${who} · ${formatClock(entry.createdAt)}`,
        stage: (
          // eslint-disable-next-line @next/next/no-img-element -- streamed from an authenticated route, not optimizable
          <img
            alt={`Image from ${who}`}
            className="max-h-full max-w-full object-contain"
            src={src}
          />
        ),
        thumbnail: (
          // eslint-disable-next-line @next/next/no-img-element -- streamed from an authenticated route, not optimizable
          <img alt="" className="size-full object-cover" src={src} />
        ),
      },
    ];
  });
  const openImage = (messageId: number) => {
    const at = viewerItems.findIndex(
      (item) => item.key === `message-${messageId}`,
    );
    if (at >= 0) setViewing(at);
  };

  const firstStaffId = optimisticMessages.find(
    (entry) => entry.sender === "staff",
  )?.id;

  return (
    <>
      <div
        className="max-h-[60vh] min-h-0 flex-1 overflow-y-auto bg-background lg:max-h-none"
        ref={threadRef}
      >
        <ol
          aria-label="Message thread"
          className="flex min-h-full flex-col justify-end gap-[18px] px-5 py-7 sm:px-8"
        >
          <li className="flex justify-center">
            <p className="rounded-full bg-surface-soft px-3.5 py-1.5 text-xs tracking-[0.35px] text-muted">
              Ticket opened · {formatDayAndClock(createdAt)}
            </p>
          </li>
          {assistantSummary ? (
            <li className="flex">
              <AssistantSummaryCard summary={assistantSummary} />
            </li>
          ) : null}
          {optimisticMessages.map((threadMessage) => {
            const mine = threadMessage.sender === "customer";
            const ai = threadMessage.sender === "assistant";
            return (
              <Fragment key={threadMessage.id}>
                {threadMessage.id === firstStaffId ? (
                  <li className="flex justify-center">
                    <p className="rounded-full bg-surface-soft px-3.5 py-1.5 text-xs tracking-[0.35px] text-muted">
                      Customer Care joined the conversation
                    </p>
                  </li>
                ) : null}
                <li
                  className={cn(
                    "flex gap-3",
                    mine ? "justify-end" : "items-end",
                    threadMessage.pending && "opacity-70",
                  )}
                >
                  {mine ? null : (
                    <span
                      aria-hidden
                      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-lavender text-[13px] font-medium tracking-[0.35px] text-primary"
                    >
                      {ai ? <Sparkles className="size-4" /> : "CC"}
                    </span>
                  )}
                  <div
                    className={cn(
                      "flex min-w-0 max-w-[560px] flex-col gap-1.5",
                      mine ? "items-end" : "items-start",
                    )}
                  >
                    {mine ? null : (
                      <p className="flex items-center gap-2 text-[13px] font-medium leading-[1.4] tracking-[0.35px] text-ink">
                        {ai ? "AI assistant" : "Customer Care"}
                        <span className="rounded-full bg-lavender px-2.5 py-0.5 text-xs text-primary">
                          {ai ? "AI" : "Staff"}
                        </span>
                      </p>
                    )}
                    <div
                      className={cn(
                        "relative flex w-fit max-w-full flex-col gap-1.5 rounded-lg px-[18px] py-3 text-base leading-[1.6] tracking-[0.35px]",
                        mine
                          ? "bg-primary text-white"
                          : "bg-surface-soft text-ink",
                      )}
                      data-bubble={mine ? "mine" : "theirs"}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "absolute bottom-3 size-2.5 rotate-45",
                          mine ? "-right-1 bg-primary" : "-left-1 bg-surface-soft",
                        )}
                        data-bubble-tail
                      />
                      {threadMessage.body ? (
                        <p className="whitespace-pre-wrap break-words">
                          <LinkedText text={threadMessage.body} />
                        </p>
                      ) : null}
                      {imageOf(threadMessage) ? (
                        <MessageAttachment
                          alt={
                            threadMessage.previewUrl
                              ? "Being sent with this Message"
                              : "Attached to this Message"
                          }
                          mine={mine}
                          onKind={(kind) => {
                            if (kind !== "image")
                              setNotImages((current) =>
                                new Set(current).add(threadMessage.id),
                              );
                          }}
                          onOpenImage={() => openImage(threadMessage.id)}
                          pending={threadMessage.pending}
                          src={imageOf(threadMessage)!}
                        />
                      ) : null}
                      <p
                        className={cn(
                          "text-xs tracking-[0.35px]",
                          mine ? "text-white/70" : "text-muted",
                        )}
                      >
                        {threadMessage.pending ? (
                          <span className="inline-flex items-center gap-1"><Spinner className="size-3" />sending…</span>
                        ) : (
                          <time
                            dateTime={threadMessage.createdAt.toISOString()}
                          >
                            {formatClock(threadMessage.createdAt)}
                          </time>
                        )}
                      </p>
                    </div>
                  </div>
                </li>
              </Fragment>
            );
          })}
        </ol>
      </div>
      {completed ? (
        <div className="flex shrink-0 flex-col gap-2 border-t border-line bg-white px-6 py-5">
          <p className="text-sm tracking-[0.35px] text-ink">
            This Ticket is completed, so it can&apos;t be reopened or replied
            to.
          </p>
          <Link
            className="w-fit text-sm font-medium text-primary hover:underline"
            href={`/support/new?followUp=${ticketId}`}
          >
            Need more help?
          </Link>
        </div>
      ) : (
        <div className="flex shrink-0 flex-col gap-2.5 border-t border-line bg-white px-6 pb-5 pt-4">
          <div className="flex flex-wrap gap-2">
            {quickReplies.map((reply) => (
              <button
                className="rounded-full border border-line bg-white px-3.5 py-2 text-sm tracking-[0.35px] text-ink transition-colors hover:bg-lavender-soft"
                key={reply}
                onClick={() => setDraft(reply)}
                type="button"
              >
                {reply}
              </button>
            ))}
          </div>
          <form action={submit} className="flex flex-col gap-2.5" ref={formRef}>
            <div className="flex flex-col gap-2">
              {image && imagePreview ? (
                <div className="flex px-1 pt-1">
                  <div className="relative size-16">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the picked file */}
                    <img
                      alt={`Selected image: ${image.name}`}
                      className="size-16 object-cover"
                      src={imagePreview}
                    />
                    <button
                      aria-label={`Remove ${image.name}`}
                      className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-white text-ink shadow"
                      onClick={() => {
                        setImage(undefined);
                        if (picker.current) picker.current.value = "";
                      }}
                      type="button"
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="flex items-center gap-2 rounded-full border border-line bg-white py-1.5 pl-3 pr-1.5 focus-within:ring-2 focus-within:ring-ring">
                <label
                  className={cn(
                    "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted transition-colors hover:text-primary focus-within:ring-2 focus-within:ring-ring",
                  )}
                  htmlFor="ticket-reply-attachment"
                  title="Attach an image (JPEG or PNG up to 5 MB)"
                >
                  <Paperclip
                    aria-hidden
                    className="size-[18px]"
                    strokeWidth={1.5}
                  />
                  <span className="sr-only">
                    Attach an image (JPEG or PNG up to 5 MB)
                  </span>
                </label>
                <input
                  accept="image/jpeg,image/png"
                  className="sr-only"
                  id="ticket-reply-attachment"
                  name="attachment"
                  onChange={(event) => {
                    // Cancelling the file dialog sends no file; keep the one already picked.
                    const file = event.target.files?.[0];
                    if (file) setImage(file);
                  }}
                  ref={picker}
                  type="file"
                />
                <div className="min-w-0 flex-1">
                <label className="block" htmlFor="ticket-reply">
                  <span className="sr-only">Write a message</span>
                  <textarea
                    className="block max-h-32 min-h-[26px] w-full resize-none bg-transparent px-1 py-0.5 text-base leading-[1.6] tracking-[0.35px] text-ink outline-none placeholder:text-muted"
                    id="ticket-reply"
                    maxLength={2_000}
                    name="body"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        formRef.current?.requestSubmit();
                      }
                    }}
                    placeholder="Write a message…"
                    required={!image}
                    rows={1}
                    value={draft}
                  />
                </label>
                <CharacterCount className="px-1" length={draft.length} max={2_000} />
                </div>
                <button
                  aria-label="Send message"
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-white transition-colors hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={!draft.trim() && !image}
                  type="submit"
                >
                  <SendHorizontal
                    aria-hidden
                    className="size-5"
                    strokeWidth={1.5}
                  />
                </button>
              </div>
            </div>
            {message ? (
              <p className="px-2 text-sm text-red-700" role="alert">
                {message}
              </p>
            ) : null}
          </form>
          <p className="text-xs tracking-[0.35px] text-muted">
            Images: JPEG or PNG up to 5 MB · Our team replies Mon–Sat, 9:00am –
            6:00pm
          </p>
        </div>
      )}
      <PhotoViewer
        index={viewing}
        items={viewerItems}
        label="Images in this conversation"
        noun="image"
        onIndexChange={setViewing}
      />
    </>
  );
}
