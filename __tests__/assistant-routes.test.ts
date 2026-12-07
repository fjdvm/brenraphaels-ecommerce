import { beforeEach, describe, expect, test, vi } from "vitest";

const { answerOrderQuestion, currentVisitor, sendHandoff, prepareHandoff } = vi.hoisted(() => ({
  answerOrderQuestion: vi.fn(),
  currentVisitor: vi.fn(),
  sendHandoff: vi.fn(),
  prepareHandoff: vi.fn(),
}));

vi.mock("@/lib/customer/current-visitor", () => ({ currentVisitor }));
vi.mock("@/lib/security/same-origin", () => ({ isSameOrigin: () => true }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/assistant/rate-limit", () => ({ assistantMinute: () => async () => ({ allowed: true }) }));
vi.mock("@/lib/assistant/answer", async (importOriginal) => ({ ...(await importOriginal<object>()), answerOrderQuestion }));
vi.mock("@/lib/assistant-handoff/handoff", async (importOriginal) => ({ ...(await importOriginal<object>()), sendHandoff, prepareHandoff }));

import { POST as handoff } from "@/app/api/assistant/handoff/route";
import { POST as handoffSend } from "@/app/api/assistant/handoff/send/route";
import { POST as messages } from "@/app/api/assistant/messages/route";
import { failureReply } from "@/lib/assistant/panel";

const post = (body: unknown, url = "http://localhost/api/assistant/messages") =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  vi.restoreAllMocks();
  currentVisitor.mockReset().mockResolvedValue({ state: "customer", customer: { userId: "jane", email: "jane@example.com" } });
  answerOrderQuestion.mockReset().mockResolvedValue({ chatId: 1, outcome: "answered", text: "Your order is confirmed.", ticketButton: false });
  sendHandoff.mockReset();
  prepareHandoff.mockReset();
});

describe("POST /api/assistant/messages", () => {
  test("passes the cleaned message on", async () => {
    const response = await messages(post({ message: "  Where   is\tmy order? ", pageOrderId: 4 }));
    expect(response.status).toBe(200);
    expect(answerOrderQuestion).toHaveBeenCalledWith(expect.objectContaining({ customerId: "jane", message: "Where is my order?", pageOrderId: 4 }), expect.anything());
  });

  test("a body that is not JSON is a 400 with a plain sentence", async () => {
    const response = await messages(post("{not json"));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "We couldn't read that request. Please try again." });
    expect(answerOrderQuestion).not.toHaveBeenCalled();
  });

  test("a message with hidden characters comes back as a refused reply in the Customer's language, and nothing is stored", async () => {
    const english = await messages(post({ message: "where is\u200b my order" }));
    expect(english.status).toBe(422);
    expect(await english.json()).toEqual({
      outcome: "rejected", reason: "invalid_characters", text: "Please send your message again without hidden or special characters.", ticketButton: false,
    });
    const taglish = await (await messages(post({ message: "nasaan na po ang order ko\u202e" }))).json();
    expect(taglish.text).toContain("Paki-send po ulit");
    expect(answerOrderQuestion).not.toHaveBeenCalled();
  });

  test("an empty or too long message is refused the same way", async () => {
    expect(await (await messages(post({ message: "   " }))).json()).toMatchObject({ outcome: "rejected", reason: "empty", text: "Type your question first." });
    expect(await (await messages(post({ message: "a".repeat(501) }))).json()).toMatchObject({ outcome: "rejected", reason: "too_long" });
  });

  test("unknown fields and bad ids are a 422 with the field's message", async () => {
    const extra = await messages(post({ message: "hi", admin: true }));
    expect(extra.status).toBe(422);
    const badId = await messages(post({ message: "hi", pageOrderId: -3 }));
    expect(badId.status).toBe(422);
    expect(await badId.json()).toMatchObject({ error: "Choose a valid order", fieldErrors: { pageOrderId: ["Choose a valid order"] } });
  });

  test("a failure inside answers JSON with the fallback and the Ticket button", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answerOrderQuestion.mockRejectedValue(new Error("database is down"));
    const response = await messages(post({ message: "Where is my order?" }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual(failureReply());
  });

  test("only a signed-in Customer may ask", async () => {
    currentVisitor.mockResolvedValue({ state: "guest" });
    expect((await messages(post({ message: "hi" }))).status).toBe(401);
  });
});

describe("POST /api/assistant/handoff", () => {
  test("a bad chat id says so instead of a generic sentence", async () => {
    const response = await handoff(post({ chatId: "1" }, "http://localhost/api/assistant/handoff"));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "Choose a valid chat" });
    expect(prepareHandoff).not.toHaveBeenCalled();
  });
});

describe("POST /api/assistant/handoff/send", () => {
  const url = "http://localhost/api/assistant/handoff/send";

  test("a note over the limit is a 422 with the field's message, and no Ticket opens", async () => {
    const response = await handoffSend(post({ chatId: 1, summary: "a".repeat(1_001) }, url));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: "Must be 1000 characters or fewer", fieldErrors: { summary: ["Must be 1000 characters or fewer"] } });
    expect(sendHandoff).not.toHaveBeenCalled();
  });

  test("a note with hidden characters is refused with a clear reason", async () => {
    const response = await handoffSend(post({ chatId: 1, summary: "Leaked\u202e jar" }, url));
    expect(await response.json()).toMatchObject({ error: "Enter a note without invisible characters" });
  });

  test("a body that is not JSON is a 400", async () => {
    expect((await handoffSend(post("", url))).status).toBe(400);
  });
});
