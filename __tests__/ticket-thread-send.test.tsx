// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock("@/app/(site)/(protected)/support/actions", () => ({ sendMessage }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { TicketThread } from "@/components/features/support/ticket-thread";
import type { SendMessageState } from "@/app/(site)/(protected)/support/actions";
import type { ConnectLive, LiveConnection } from "@/lib/support/live";

type LiveFrame = Parameters<LiveConnection["send"]>[0];

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const at = new Date("2026-11-17T15:48:00Z");

function relay() {
  const sent: LiveFrame[] = [];
  const connect: ConnectLive = () => ({ close: vi.fn(), send: (frame) => void sent.push(frame) });
  return { connect, sent };
}

const view = (connect: ConnectLive) =>
  render(<TicketThread connect={connect} createdAt={at} messages={[]} ticketId={9} />);

const box = () => screen.getByLabelText("Write a message") as HTMLTextAreaElement;

describe("sending a Message is instant", () => {
  test("shows the Message at once as sending, with the box empty and free, and relays it once saved", async () => {
    const user = userEvent.setup();
    const live = relay();
    let finish!: (state: SendMessageState) => void;
    sendMessage.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    view(live.connect);

    await user.type(box(), "Where is my order?");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("Where is my order?")).toBeTruthy();
    expect(await screen.findByText("sending…")).toBeTruthy();
    expect(box().value).toBe("");
    expect(box().disabled).toBe(false);
    // Nothing reaches the team before it is saved.
    expect(live.sent).toEqual([]);

    await act(async () => finish({ sent: true, messageId: 41 }));
    await waitFor(() =>
      expect(live.sent).toEqual([{ type: "message", id: "41", text: "Where is my order?" }]),
    );
  });

  test("takes a second Message while the first is saving and saves them in the order sent", async () => {
    const user = userEvent.setup();
    const finishes: ((state: SendMessageState) => void)[] = [];
    sendMessage.mockImplementation(() => new Promise((resolve) => void finishes.push(resolve)));
    view(relay().connect);

    await user.type(box(), "First");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await user.type(box(), "Second");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("First")).toBeTruthy();
    expect(await screen.findByText("Second")).toBeTruthy();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect((sendMessage.mock.calls[0][2] as FormData).get("body")).toBe("First");

    await act(async () => finishes[0]({ sent: true, messageId: 1 }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    expect((sendMessage.mock.calls[1][2] as FormData).get("body")).toBe("Second");
  });

  test("takes a refused Message back, says why and gives the words back", async () => {
    const user = userEvent.setup();
    let finish!: (state: SendMessageState) => void;
    sendMessage.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    view(relay().connect);

    await user.type(box(), "Hello?");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Hello?")).toBeTruthy();

    await act(async () => finish({ message: "This Ticket is completed." }));

    await waitFor(() => expect(box().value).toBe("Hello?"));
    expect(screen.getByRole("alert").textContent).toBe("This Ticket is completed.");
    expect(screen.queryByText("sending…")).toBeNull();
  });
});
