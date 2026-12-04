// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

const { sendMessage } = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock("@/app/(site)/(protected)/support/actions", () => ({ sendMessage }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img alt={alt} src={src} />,
}));

import { TicketThread } from "@/components/features/support/ticket-thread";
import { LinkedText } from "@/components/ui/linked-text";
import type { ConnectLive } from "@/lib/support/live";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const connect: ConnectLive = () => ({ close: vi.fn(), send: vi.fn() });
const at = new Date("2026-11-17T15:48:00Z");
const messages = [
  { id: 1, sender: "staff" as const, body: "", attachmentPathname: null, fileId: "f1", createdAt: at },
  { id: 2, sender: "customer" as const, body: "Thanks", attachmentPathname: null, fileId: null, createdAt: at },
  { id: 3, sender: "customer" as const, body: "", attachmentPathname: null, fileId: "f3", createdAt: at },
];
const view = () => render(<TicketThread connect={connect} createdAt={at} messages={messages} ticketId={9} />);

describe("images in a Ticket thread", () => {
  test("opens full screen when clicked, and the arrows move between the thread's images", async () => {
    const user = userEvent.setup();
    view();
    const open = screen.getAllByRole("button", { name: "View image full size" });
    expect(open).toHaveLength(2);

    await user.click(open[0]);
    const viewer = await screen.findByRole("dialog", { name: "Images in this conversation" });
    expect(viewer.textContent).toContain("1 / 2");
    expect(viewer.textContent).toContain("Customer Care ·");
    expect(within(viewer).getByAltText("Image from Customer Care").getAttribute("src")).toBe("/api/support/attachments/1");

    await user.click(within(viewer).getByRole("button", { name: "Next image" }));
    expect(viewer.textContent).toContain("2 / 2");
    expect(viewer.textContent).toContain("You ·");
    expect(within(viewer).getByAltText("Image from You").getAttribute("src")).toBe("/api/support/attachments/3");

    await user.click(within(viewer).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("replying with a picture", () => {
  test("needs no words once an image is picked", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    sendMessage.mockResolvedValue({ sent: true, messageId: 10 });
    view();
    const box = screen.getByLabelText("Write a message") as HTMLTextAreaElement;
    expect(box.required).toBe(true);

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "p.png", { type: "image/png" })] } });
    await waitFor(() => expect((screen.getByLabelText("Write a message") as HTMLTextAreaElement).required).toBe(false));

    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect((sendMessage.mock.calls[0][2] as FormData).get("body")).toBe("");
  });
});

describe("attachments that are not images", () => {
  const one = [{ id: 5, sender: "staff" as const, body: "", attachmentPathname: null, fileId: "f5", createdAt: at }];
  const show = () => render(<TicketThread connect={connect} createdAt={at} messages={one} ticketId={9} />);

  test("shows a spinner until the image loads", () => {
    show();
    expect(screen.getByRole("status").textContent).toContain("Loading attachment");

    fireEvent.load(screen.getByAltText("Attached to this Message"));
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("plays a video, and leaves it out of the photo viewer", () => {
    show();
    fireEvent.error(screen.getByAltText("Attached to this Message"));

    const video = document.querySelector("video")!;
    expect(video.getAttribute("src")).toBe("/api/support/attachments/5");
    expect(video.hasAttribute("controls")).toBe(true);
    expect(screen.queryByRole("button", { name: "View image full size" })).toBeNull();
  });

  test("opens a document in a new tab", () => {
    show();
    fireEvent.error(screen.getByAltText("Attached to this Message"));
    fireEvent.error(document.querySelector("video")!);

    const link = screen.getByRole("link", { name: "Open attachment" });
    expect(link.getAttribute("href")).toBe("/api/support/attachments/5");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(document.querySelector("video")).toBeNull();
  });
});

describe("message text", () => {
  test("turns an address into a link that opens in a new tab", () => {
    const text = [{ id: 6, sender: "staff" as const, body: "Sundan: https://share.sandbox.lalamove.com?PH1&lang=en_PH.", attachmentPathname: null, fileId: null, createdAt: at }];
    render(<TicketThread connect={connect} createdAt={at} messages={text} ticketId={9} />);

    const link = screen.getByRole("link", { name: "https://share.sandbox.lalamove.com?PH1&lang=en_PH" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });
});

describe("sending", () => {
  test("shows an upload spinner on the picture while it sends", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    sendMessage.mockReturnValue(new Promise(() => {}));
    view();

    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "p.png", { type: "image/png" })] } });
    await user.click(await screen.findByRole("button", { name: "Send message" }));

    const sent = await screen.findByAltText("Being sent with this Message");
    fireEvent.load(sent);
    expect(within(sent.parentElement!).getByRole("status").textContent).toContain("Uploading");
  });

  test("Enter sends and Shift+Enter starts a new line", async () => {
    const user = userEvent.setup();
    sendMessage.mockResolvedValue({ sent: true, messageId: 11 });
    view();
    const box = screen.getByLabelText("Write a message") as HTMLTextAreaElement;

    await user.type(box, "One{Shift>}{Enter}{/Shift}Two");
    expect(box.value).toBe("One\nTwo");
    expect(sendMessage).not.toHaveBeenCalled();

    await user.type(box, "{Enter}");
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect((sendMessage.mock.calls[0][2] as FormData).get("body")).toBe("One\nTwo");
  });
});

describe("LinkedText", () => {
  test("never links anything but http(s), and keeps a closing period outside", () => {
    render(<p data-testid="p"><LinkedText text="javascript:alert(1) <b>x</b> see https://a.example/p." /></p>);

    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["https://a.example/p"]);
    expect(screen.getByTestId("p").querySelector("b")).toBeNull();
    expect(screen.getByTestId("p").textContent).toBe("javascript:alert(1) <b>x</b> see https://a.example/p.");
  });
});
