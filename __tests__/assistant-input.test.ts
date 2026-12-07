import { describe, expect, test } from "vitest";

import { replyFromBody, errorText, failureReply, fallbackReplyText } from "../lib/assistant/panel";
import { assistantMessageRequest, handoffSendRequest, rejectionReasonFor } from "../lib/assistant/schemas";
import { maxMessageLength } from "../lib/assistant/policy";
import { chatMessageField } from "../lib/validators/fields";
import { cleanChatText, cleanModelOutput, hasInvisibleCharactersOutsideEmoji } from "../lib/validators/sanitize";

const message = chatMessageField({ max: maxMessageLength });
const firstError = (value: unknown) => {
  const result = message.safeParse(value);
  return result.success ? undefined : result.error.issues[0].message;
};

describe("a chat message", () => {
  test("is put in one Unicode form with single spaces", () => {
    expect(message.parse("  Nasaan   na po\tang order ko?  ")).toBe("Nasaan na po ang order ko?");
    // "é" typed as e + combining accent becomes the single character.
    expect(message.parse("Café ube")).toBe("Café ube");
  });

  test("keeps Taglish, the peso sign, emoji and emoji joined into one", () => {
    for (const text of ["Magkano po ₱350 delivery?", "Salamat! 🙏🏽", "Para sa 👨\u200d👩\u200d👧 namin", "🏳️\u200d🌈 ok"]) {
      expect(message.parse(text)).toBe(text);
    }
  });

  test("turns away hidden characters with a clear reason, instead of quietly removing them", () => {
    for (const text of ["where is\u200b my order", "order \u202e#12", "hi\u0007", "a\u2060b"]) {
      expect(firstError(text), JSON.stringify(text)).toBe("Enter a message without invisible characters");
    }
    // A joiner that is not between two emoji is hidden text.
    expect(firstError("ab\u200dcd")).toBe("Enter a message without invisible characters");
  });

  test("turns away characters a message never holds", () => {
    expect(firstError("order  please")).toBe("Use letters, numbers, punctuation and emoji only");
  });

  test("is required and has a length limit, in the assistant's own words", () => {
    expect(firstError("   ")).toBe("Type your question first.");
    expect(firstError(42)).toBe("Type your question first.");
    expect(firstError("a".repeat(maxMessageLength + 1))).toBe(`Please keep your message under ${maxMessageLength} characters.`);
    expect(message.parse(`${"a".repeat(maxMessageLength)}   `)).toHaveLength(maxMessageLength);
  });

  test("each failure maps to the reason the chat shows", () => {
    const reason = (value: unknown) => {
      const result = assistantMessageRequest.safeParse({ message: value });
      return result.success ? undefined : rejectionReasonFor(result.error.issues[0]);
    };
    expect(reason("")).toBe("empty");
    expect(reason("a".repeat(maxMessageLength + 1))).toBe("too_long");
    expect(reason("hi\u200b")).toBe("invalid_characters");
    expect(reason("")).toBe("invalid_characters");
  });

  test("the request takes only the known fields, and ids are positive whole numbers", () => {
    expect(assistantMessageRequest.safeParse({ message: "hi", extra: 1 }).success).toBe(false);
    expect(assistantMessageRequest.safeParse({ message: "hi", chatId: -1 }).success).toBe(false);
    expect(assistantMessageRequest.safeParse({ message: "hi", pageOrderId: 1.5 }).success).toBe(false);
    expect(assistantMessageRequest.parse({ message: "hi", chatId: 3, pickedOrderId: 7 })).toEqual({ message: "hi", chatId: 3, pickedOrderId: 7 });
  });

  test("the cleaner and the hidden-character check agree on emoji joiners", () => {
    expect(hasInvisibleCharactersOutsideEmoji("👨\u200d👩\u200d👧")).toBe(false);
    expect(cleanChatText("👨\u200d👩\u200d👧 \u200b ok")).toBe("👨\u200d👩\u200d👧 ok");
  });
});

describe("a Handoff note", () => {
  test("is cleaned, keeps line breaks and has its limit", () => {
    expect(handoffSendRequest.parse({ chatId: 1, summary: "  Leaked jar.\r\n\r\nPlease call.  " }).summary).toBe("Leaked jar.\n\nPlease call.");
    const tooLong = handoffSendRequest.safeParse({ chatId: 1, summary: "a".repeat(1_001) });
    expect(tooLong.success ? undefined : tooLong.error.issues[0].message).toBe("Must be 1000 characters or fewer");
    const hidden = handoffSendRequest.safeParse({ chatId: 1, summary: "Leaked\u200b jar" });
    expect(hidden.success ? undefined : hidden.error.issues[0].message).toBe("Enter a note without invisible characters");
  });
});

describe("what a model writes", () => {
  test("loses control, bidi and zero-width characters and odd spaces, and keeps line breaks", () => {
    expect(cleanModelOutput("Your order\u202e is \u200bready\u0007.\r\nPickup 10:19\u202fAM.\n\n\n\nThanks"))
      .toBe("Your order is ready.\nPickup 10:19 AM.\n\nThanks");
  });
});

describe("what the panel shows for a response", () => {
  test("a well-formed reply as it is, whatever the status", () => {
    const rejected = { outcome: "rejected", reason: "invalid_characters", text: "Please send your message again.", ticketButton: false };
    expect(replyFromBody(422, rejected)).toMatchObject({ outcome: "rejected", text: "Please send your message again." });
  });

  test("a route's sentence for a 4xx, our own words otherwise", () => {
    expect(replyFromBody(401, { error: "Sign in to use the assistant." }).text).toBe("Sign in to use the assistant.");
    expect(replyFromBody(429, { error: "rate_limited" }).text).toBe(fallbackReplyText);
    expect(replyFromBody(500, { error: "stack trace" }).text).toBe(fallbackReplyText);
    expect(replyFromBody(200, { outcome: "answered" })).toEqual(failureReply());
    expect(replyFromBody(200, "<html>")).toEqual(failureReply());
    expect(errorText(400, { error: 7 }, "fallback")).toBe("fallback");
  });
});
