// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/(site)/(protected)/profile/orders/actions", () => ({ markOrderReceived: vi.fn(), submitOrderFeedback: vi.fn() }));

import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import type { Order } from "@/lib/orders/orders";
import type { ReturnOffer } from "@/lib/returns/return-offers";

const now = Date.parse("2026-10-24T12:00:00Z");
const fetchMock = vi.fn();
/** Files go to storage with XMLHttpRequest (for real progress); this hands each upload to `fetchMock`. */
class StorageUpload {
  status = 0; responseURL = ""; url = ""; headers: Record<string, string> = {};
  upload = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open(_method: string, url: string) { this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  abort() { this.onabort?.(); }
  send(body: Blob) {
    Promise.resolve(fetchMock(this.url, { method: "PUT", headers: this.headers, body })).then(
      (response: Response) => { this.status = response.status; this.responseURL = this.url; this.onload?.(); },
      () => this.onerror?.(),
    );
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("XMLHttpRequest", StorageUpload);
  fetchMock.mockReset();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const order: Order = {
  id: 7, fulfillmentMethod: "pickup", paymentMethod: "cash-on-delivery", status: "delivered", subtotalInCentavos: 20_900,
  deliveryFeeInCentavos: null, createdAt: new Date("2026-10-10T06:00:00Z"), deliveredAt: new Date(now - 60 * 60_000), lines: [], deliveryAddress: null,
  paymentProof: null, paidById: null, paidByName: null, paidAt: null, deliveryPhotoRemovedAt: null, deliveryPhotoFileId: null, courier: null,
};
const line = (id: number, returnable = true) => ({ id, productName: `Item ${id}`, sizeLabel: "Small", quantity: 1, priceInCentavos: 10_000, imageUrl: null, returnable });
const offer = (patch: Partial<ReturnOffer> = {}): ReturnOffer => ({
  deliveredAtMs: now - 60 * 60_000, windowExtended: false, paymentMethod: "gcash", lines: [line(1), line(2), line(3, false)], requested: null, declined: null, savedRefundDestination: null, refundable: true, ...patch,
});
const renderOrder = (returnOffer: ReturnOffer | null, returnInProgress = false) =>
  render(<OrdersBrowser focusOrderId={7} orders={[{ order, feedback: null, returnInProgress, returnOffer }]} />);

const photo = new File(["x"], "defect.png", { type: "image/png" });
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

/** The shop's policy: a video of the label, and the lot code of each item and the expiry date read off it. */
async function addLabelInfo(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.upload(within(dialog).getByLabelText(/^Video/), new File(["v"], "v.mp4", { type: "video/mp4" }));
  await user.type(within(dialog).getByLabelText(/^Lot code/), "BR-2611-A");
  fireEvent.change(within(dialog).getByLabelText(/^Expiry date/), { target: { value: "2099-12-20" } });
}

/** Returns are refund-only (2026-12-06), so every request carries confirmed refund details. */
async function addRefundDetails(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.selectOptions(within(dialog).getByLabelText(/^Refund method/), "gcash");
  fireEvent.change(within(dialog).getByLabelText(/^Account name/), { target: { value: "Maria Santos" } });
  fireEvent.change(within(dialog).getByLabelText(/^Account number/), { target: { value: "09171234567" } });
  await user.click(within(dialog).getByRole("checkbox", { name: /I confirm these refund details/ }));
}

describe("Return button", () => {
  test("shows with the time left on an eligible Order", async () => {
    renderOrder(offer());
    expect(await screen.findByRole("button", { name: "Request a refund" })).toBeTruthy();
    expect(screen.getByText("23h 0m left")).toBeTruthy();
  });

  test("a declined Return shows its reason instead of the Return button, even inside the window", async () => {
    renderOrder(offer({ declined: { number: "RMA-12", reason: "The batch code in the video does not match." } }));
    expect(await screen.findByText(/Return RMA-12 was declined/)).toBeTruthy();
    expect(screen.getByText("The batch code in the video does not match.", { exact: false })).toBeTruthy();
    expect(screen.getByText("Reason for decline:")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  test("shows Refund window closed instead once 24 hours have passed", async () => {
    renderOrder(offer({ deliveredAtMs: now - 25 * 3_600_000 }));
    expect(await screen.findByText("Refund window closed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  test("is absent without an offer, or when every item is already in a Return", () => {
    renderOrder(null);
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
    cleanup();
    renderOrder(offer({ lines: [line(3, false)] }));
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
  });
});

describe("Return form", () => {
  async function open() {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, applyAccept: false });
    renderOrder(offer());
    await user.click(await screen.findByRole("button", { name: "Request a refund" }));
    return { user, dialog: await screen.findByRole("dialog") };
  }

  test("lists whole items and disables ones already in a Return", async () => {
    const { dialog } = await open();
    expect((within(dialog).getByRole("checkbox", { name: /Item 1/ }) as HTMLInputElement).disabled).toBe(false);
    expect((within(dialog).getByRole("checkbox", { name: /Item 3/ }) as HTMLInputElement).disabled).toBe(true);
  });

  test("offers a refund the way the Customer paid, with the amount for the chosen items", async () => {
    const { user, dialog } = await open();
    expect(within(dialog).getByText("Refund to GCash")).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    expect(within(dialog).getByText(/Refund to GCash · ₱100/)).toBeTruthy();
    expect(within(dialog).getByText(/goes back through your GCash payment/i)).toBeTruthy();
  });

  test("offers no replacement: the Customer is told to place a new Order instead", async () => {
    const { dialog } = await open();
    expect(within(dialog).queryByRole("radio", { name: /Replacement/ })).toBeNull();
    expect(within(dialog).getByText(/we do not send replacements\. Want a new one instead\? Place a new Order\./)).toBeTruthy();
    expect(within(dialog).queryByText(/Cash on Delivery/)).toBeNull();
  });

  test("keeps Review disabled, names every missing field and sends nothing", async () => {
    const { dialog } = await open();
    expect((within(dialog).getByRole("button", { name: "Review request" }) as HTMLButtonElement).disabled).toBe(true);
    const stillNeeded = within(dialog).getByTestId("return-still-needed").textContent;
    for (const missing of ["Choose at least one item to return.", "Choose a reason.", "Attach one to three photos."]) {
      expect(stillNeeded).toContain(missing);
    }
    expect(within(dialog).queryByRole("button", { name: "Yes, send request" })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("refuses a wrong or oversized file straight away", async () => {
    const { user, dialog } = await open();
    await user.upload(within(dialog).getByLabelText(/Photos/), new File(["x"], "a.gif", { type: "image/gif" }), );
    expect(within(dialog).getByRole("alert").textContent).toBe("Photos must be JPG or PNG.");
    const big = new File(["x"], "v.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    await user.upload(within(dialog).getByLabelText(/Video/), big);
    expect(within(dialog).getAllByRole("alert").map((a) => a.textContent)).toContain("Videos must be 25 MB or smaller.");
  });

  test("marks required fields with an asterisk and leaves the Note optional", async () => {
    const { dialog } = await open();
    for (const name of ["Items to refund", "Reason", "Photos", "Video", "Expiry date"]) {
      const label = within(dialog).getByText((_, element) => element?.matches("label, legend") === true && element.textContent === `${name}*`);
      expect(label.querySelector("[aria-hidden]")?.textContent).toBe("*");
    }
    expect(within(dialog).getByText("Note (optional)").textContent).toBe("Note (optional)");
    expect(within(dialog).getByLabelText(/^Note/).getAttribute("aria-required")).toBeNull();
  });

  test("asks for the lot code of each chosen item, and only of chosen items", async () => {
    const { user, dialog } = await open();
    expect(within(dialog).queryByLabelText(/^Lot code/)).toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 2/ }));
    const lots = within(dialog).getAllByLabelText(/^Lot code/);
    expect(lots).toHaveLength(2);
    for (const lot of lots) expect(lot.getAttribute("aria-required")).toBe("true");
    expect(within(dialog).getAllByText((_, element) => element?.tagName === "LABEL" && element.textContent === "Lot code*")).toHaveLength(2);
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 2/ }));
    expect(within(dialog).getAllByLabelText(/^Lot code/)).toHaveLength(1);
  });

  test("shows the label hints in neutral text, never red while Review is held back", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    const batch = within(dialog).getByLabelText(/^Lot code/);
    const expiry = within(dialog).getByLabelText(/^Expiry date/);
    expect(within(dialog).getAllByText("As printed on the product label.")).toHaveLength(1);
    expect(within(dialog).queryAllByRole("alert")).toHaveLength(0);
    expect(batch.getAttribute("aria-invalid")).toBe("false");

    expect((within(dialog).getByRole("button", { name: "Review request" }) as HTMLButtonElement).disabled).toBe(true);
    const stillNeeded = within(dialog).getByTestId("return-still-needed").textContent;
    expect(stillNeeded).toContain("Enter the lot code of each item.");
    expect(stillNeeded).toContain("Enter the expiry date.");
    expect(expiry.getAttribute("aria-invalid")).toBe("false");
    expect(within(dialog).getAllByText("As printed on the product label.")).toHaveLength(1);
  });

  test("lists each attached file with its own Remove", async () => {
    const { user, dialog } = await open();
    await user.upload(within(dialog).getByLabelText(/^Photos/), [photo, new File(["y"], "label.jpg", { type: "image/jpeg" })]);
    expect(within(dialog).getByText("defect.png")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Remove defect.png" }));
    expect(within(dialog).queryByText("defect.png")).toBeNull();
    expect(within(dialog).getByText("label.jpg")).toBeTruthy();
    expect(within(dialog).getByText("Add more photos")).toBeTruthy();
  });

  async function fillValid(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    await user.selectOptions(within(dialog).getByLabelText(/^Reason/), "damaged");
    await user.upload(within(dialog).getByLabelText(/Photos/), photo); await addLabelInfo(user, dialog);
    await addRefundDetails(user, dialog);
  }

  test("asks to confirm before anything uploads or submits", async () => {
    const { user, dialog } = await open();
    await fillValid(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Review request" }));
    expect(await screen.findByText("Send this refund request?")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Go back" }));
    expect(screen.getByText("Request a refund", { selector: "h2" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("uploads the photo, submits the Return and shows its RMA number", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/uploads")) return json({ id: "f1", uploadUrl: "https://files.test/put", uploadToken: "tok" }, 201);
      if (url === "https://files.test/put") return Promise.resolve(new Response(null, { status: 200 }));
      return json({ id: 15, number: "RMA-15", status: "requested" }, 201);
    });
    const { user, dialog } = await open();
    await fillValid(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Review request" }));
    await user.click(await screen.findByRole("button", { name: "Yes, send request" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/RMA-15 requested/));
    const submit = fetchMock.mock.calls.find(([url]) => url === "/api/orders/7/returns")!;
    expect(JSON.parse(submit[1].body)).toEqual({ orderLineIds: [1], reason: "damaged", note: "", lotCodes: [{ orderLineId: 1, lotCode: "BR-2611-A" }], expiryDate: "2099-12-20",
      preferredResolution: "refund", photoUploadTokens: ["tok"], videoUploadToken: "tok",
      refundDestination: { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", bankName: "", confirmed: true } });
    expect(refresh).toHaveBeenCalled();
  });

  test("returns to the form with the server's reason when the request is refused", async () => {
    fetchMock.mockImplementation(() => json({ error: "The 24-hour Return window has closed." }, 409));
    const { user, dialog } = await open();
    await fillValid(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Review request" }));
    await user.click(await screen.findByRole("button", { name: "Yes, send request" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The 24-hour Return window has closed.");
  });
});

describe("Refund destination", () => {
  const saved = { method: "gcash" as const, accountName: "Maria Santos", accountNumber: "09171234567", bankName: null };

  async function openForRefund(returnOffer = offer()) {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, applyAccept: false });
    renderOrder(returnOffer);
    await user.click(await screen.findByRole("button", { name: "Request a refund" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    await user.selectOptions(within(dialog).getByLabelText(/^Reason/), "damaged");
    await user.upload(within(dialog).getByLabelText(/Photos/), photo); await addLabelInfo(user, dialog);
    return { user, dialog };
  }

  test("asks for the method, account name and number, never pre-filled from a payment proof", async () => {
    const { user, dialog } = await openForRefund();
    expect(within(dialog).getByLabelText(/^Refund method/)).toBeTruthy();
    expect((within(dialog).getByLabelText(/^Account name/) as HTMLInputElement).value).toBe("");
    expect(within(dialog).queryByLabelText("Bank name")).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/^Refund method/), "bank-transfer");
    expect(within(dialog).getByLabelText(/^Bank name/)).toBeTruthy();
  });

  test("pre-fills only from the details the Customer confirmed before", async () => {
    const { dialog } = await openForRefund(offer({ savedRefundDestination: saved }));
    expect((within(dialog).getByLabelText(/^Account name/) as HTMLInputElement).value).toBe("Maria Santos");
    expect((within(dialog).getByLabelText(/^Account number/) as HTMLInputElement).value).toBe("09171234567");
    expect((within(dialog).getByLabelText(/^Refund method/) as HTMLSelectElement).value).toBe("gcash");
  });

  test("names every missing detail and will not review until the Customer confirms them", async () => {
    const { dialog } = await openForRefund();
    expect((within(dialog).getByRole("button", { name: "Review request" }) as HTMLButtonElement).disabled).toBe(true);
    const stillNeeded = within(dialog).getByTestId("return-still-needed").textContent;
    for (const missing of ["Choose where to send your refund.", "Enter the account name.", "Enter the account number.", "Confirm your refund details before continuing."]) {
      expect(stillNeeded).toContain(missing);
    }
    expect(screen.queryByText("Send this refund request?")).toBeNull();
  });

  test("a Cash on Delivery Order offers no Return while Cash on Delivery Returns are switched off", async () => {
    renderOrder(offer({ paymentMethod: "cash-on-delivery", refundable: true }));
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
    cleanup();
    // The same Order paid online does offer it, so the absence above is the switch, not a slow render.
    renderOrder(offer());
    expect(await screen.findByRole("button", { name: "Request a refund" })).toBeTruthy();
  });

  test("shows the details on the confirm step and sends them confirmed", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/uploads")) return json({ id: "f1", uploadUrl: "https://files.test/put", uploadToken: "tok" }, 201);
      if (url === "https://files.test/put") return Promise.resolve(new Response(null, { status: 200 }));
      return json({ id: 15, number: "RMA-15", status: "requested" }, 201);
    });
    const { user, dialog } = await openForRefund(offer({ savedRefundDestination: saved }));
    await user.click(within(dialog).getByRole("checkbox", { name: /I confirm these refund details/ }));
    await user.click(within(dialog).getByRole("button", { name: "Review request" }));
    const summary = await screen.findByLabelText("Refund destination");
    expect(summary.textContent).toContain("09171234567");
    await user.click(screen.getByRole("button", { name: "Yes, send request" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/RMA-15 requested/));
    const submit = fetchMock.mock.calls.find(([url]) => url === "/api/orders/7/returns")!;
    expect(JSON.parse(submit[1].body).refundDestination).toEqual({ method: "gcash", accountName: "Maria Santos",
      accountNumber: "09171234567", bankName: "", confirmed: true });
  });

  test("editing a detail after confirming asks for the confirmation again", async () => {
    const { user, dialog } = await openForRefund(offer({ savedRefundDestination: saved }));
    const confirm = within(dialog).getByRole("checkbox", { name: /I confirm these refund details/ }) as HTMLInputElement;
    await user.click(confirm);
    expect(confirm.checked).toBe(true);
    await user.type(within(dialog).getByLabelText(/^Account number/), "{Backspace}");
    expect(confirm.checked).toBe(false);
  });

  test("refund boxes drop characters they never take, and count what is typed", async () => {
    const { user, dialog } = await openForRefund(offer({ savedRefundDestination: saved }));
    const number = within(dialog).getByLabelText(/^Account number/) as HTMLInputElement;
    await user.clear(number);
    await user.type(number, "09a17-1234 56789");
    expect(number.value).toBe("09171234567");
    expect(within(dialog).getByText("11/11")).toBeTruthy();
    const name = within(dialog).getByLabelText(/^Account name/) as HTMLInputElement;
    await user.clear(name);
    await user.type(name, "Ma3ria <Santos>");
    expect(name.value).toBe("Maria Santos");
  });
});

describe("Optimistic request", () => {
  async function submit(send: (url: string) => Promise<Response>) {
    fetchMock.mockImplementation(send);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, applyAccept: false });
    renderOrder(offer());
    await user.click(await screen.findByRole("button", { name: "Request a refund" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("checkbox", { name: /Item 1/ }));
    await user.selectOptions(within(dialog).getByLabelText(/^Reason/), "damaged");
    await user.upload(within(dialog).getByLabelText(/Photos/), photo); await addLabelInfo(user, dialog);
    await addRefundDetails(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "Review request" }));
    await user.click(await screen.findByRole("button", { name: "Yes, send request" }));
  }

  test("shows the Return as requested the moment the Customer confirms, before the server answers", async () => {
    await submit(() => new Promise<Response>(() => {}));
    expect((await screen.findByRole("status")).textContent).toBe("Refund requested. Sending…");
    expect(within(screen.getByRole("status")).getByTestId("spinner")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("rolls back and reopens the form with the reason when the server refuses", async () => {
    await submit(() => json({ error: "The 24-hour Return window has closed." }, 409));
    expect((await screen.findByRole("alert")).textContent).toBe("The 24-hour Return window has closed.");
    expect(screen.queryByText("Refund requested. Sending…")).toBeNull();
    expect(screen.getByRole("button", { name: "Review request" })).toBeTruthy();
  });
});

describe("Requested Return", () => {
  const requested = offer({ requested: { id: 15, number: "RMA-15" } });

  test("shows the RMA number and no Return button", () => {
    renderOrder(requested, true);
    expect(screen.getByText("Return RMA-15 requested.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Request a refund" })).toBeNull();
  });

  test("cancels only after the dialog is confirmed", async () => {
    fetchMock.mockImplementation(() => json({ id: 15, status: "cancelled" }));
    const user = userEvent.setup();
    renderOrder(requested, true);
    await user.click(screen.getByRole("button", { name: "Cancel return" }));
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Yes, cancel request" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/returns/15/cancel", expect.objectContaining({ method: "POST" })));
    expect((await screen.findByRole("status")).textContent).toBe("Refund request cancelled.");
  });

  test("keeping the Return cancels nothing, and a refused cancel shows why", async () => {
    const user = userEvent.setup();
    renderOrder(requested, true);
    await user.click(screen.getByRole("button", { name: "Cancel return" }));
    await user.click(await screen.findByRole("button", { name: "Keep request" }));
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockImplementation(() => json({ error: "Return already changed or this move is not allowed." }, 409));
    await user.click(screen.getByRole("button", { name: "Cancel return" }));
    await user.click(await screen.findByRole("button", { name: "Yes, cancel request" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already changed/);
  });
});
