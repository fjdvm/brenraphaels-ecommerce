import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LalamoveError, type LalamoveClient } from "../lib/couriers/lalamove";
import { orderCancellations, orderLalamoveBookings, orderRefunds, orders, orderXenditInvoices, ticketMessages, tickets } from "../lib/db/schema";
import { createOrderCancellations } from "../lib/orders/cancellations";
import { closeOpenInvoices } from "../lib/orders/close-invoices";
import { cancelCourierBeforePickup, PICKED_UP_REASON } from "../lib/orders/courier-cancel";
import { applyLalamoveEvent } from "../lib/orders/lalamove-booking";
import { applyXenditInvoice } from "../lib/orders/online-payment";
import { XenditError, type XenditClient, type XenditInvoice } from "../lib/payments/xendit";
import { giveRefundDestination } from "../lib/refunds/customer-destination";
import { issueRefund, switchToPayout, type RefundMailKind } from "../lib/refunds/issue-refund";
import { accountTicketSubject, remindWaitingRefunds, type ReminderKind } from "../lib/refunds/reminders";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

/** epic-crms#914: the cancel and refund failure paths of online Orders. */
let client: PGlite;
let db: TestDb;
let mails: { kind: RefundMailKind; refundId: string }[];
const DAY = 24 * 60 * 60 * 1000;
const manager = { id: "m1", name: "Ana Reyes" };

beforeEach(async () => { client = await createTestDatabase(); mails = []; });
afterEach(async () => { await client.close(); });

const deps = (xendit: XenditClient | null) => ({ db, xendit, mail: async (kind: RefundMailKind, refund: { id: string }) => { mails.push({ kind, refundId: refund.id }); } });
const invoice = (orderId: number, patch: Partial<XenditInvoice> = {}): XenditInvoice => ({
  id: "inv_1", externalId: `order-${orderId}`, status: "PAID", amountInCentavos: 35500, invoiceUrl: "https://checkout-staging.xendit.co/web/inv_1",
  expiresAt: new Date(Date.now() + 3_600_000), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH", ...patch,
});
function fakeXendit(overrides: Partial<Record<keyof XenditClient, (...args: never[]) => unknown>> = {}) {
  const ok = (id: string, status: string) => async (input: { refundId: string; amountInCentavos: number }) =>
    ({ id, referenceId: input.refundId, status, amountInCentavos: input.amountInCentavos, failureCode: null });
  return {
    createRefund: vi.fn(overrides.createRefund ?? ok("rfd_1", "PENDING")),
    createPayout: vi.fn(overrides.createPayout ?? ok("disb-1", "ACCEPTED")),
    expireInvoice: vi.fn(overrides.expireInvoice ?? (async (id: string) => ({ ...invoice(1), id, status: "EXPIRED", paidAt: null, paidAmountInCentavos: null }))),
  } as unknown as XenditClient & Record<string, ReturnType<typeof vi.fn>>;
}

describe("a To pay cancel closes the Xendit invoice", () => {
  async function cancelledWithOpenInvoice() {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: null }));
    await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PENDING", invoiceUrl: "https://x", expiresAt: new Date(Date.now() + DAY) });
    return order;
  }

  test("Xendit closes it, and the invoice is saved as expired", async () => {
    const order = await cancelledWithOpenInvoice(), xendit = fakeXendit();
    expect(await closeOpenInvoices(db as never, xendit, order.id)).toEqual(["inv_1"]);
    expect(xendit.expireInvoice).toHaveBeenCalledWith("inv_1");
    expect((await db.select().from(orderXenditInvoices))[0].status).toBe("EXPIRED");
  });

  test("Xendit down: the cancel still stands, and a late payment goes to Manager review without reopening the Order", async () => {
    const order = await cancelledWithOpenInvoice();
    const xendit = fakeXendit({ expireInvoice: async () => { throw new XenditError("down", 503); } });
    expect(await closeOpenInvoices(db as never, xendit, order.id)).toEqual([]);
    expect((await db.select().from(orders))[0].status).toBe("cancelled");
    expect(await applyXenditInvoice(db as never, invoice(order.id))).toEqual({ kind: "needs-manager-review", orderId: order.id });
    expect((await db.select().from(orders))[0].status).toBe("cancelled");
    expect((await db.select().from(orderXenditInvoices))[0].needsManagerReview).toBe(true);
  });

  test("a late payment after the payment window expired also goes to Manager review", async () => {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: null, cancelReason: "The payment window ended." }));
    expect(await applyXenditInvoice(db as never, invoice(order.id))).toMatchObject({ kind: "needs-manager-review" });
    expect((await db.select().from(orders))[0]).toMatchObject({ status: "cancelled", paidAt: null });
  });
});

describe("approving the cancellation of a dispatched Order", () => {
  async function dispatchedWithBooking(bookingStatus: string) {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "dispatched", fulfillmentMethod: "delivery", courier: "Lalamove", paidAt: new Date() }));
    await db.insert(orderLalamoveBookings).values({ id: "LL1", orderId: order.id, status: bookingStatus, priceInCentavos: 9300, bookedById: "s1", bookedByName: "Mark" });
    await db.insert(orderCancellations).values({ id: "11111111-1111-4111-8111-111111111111", orderId: order.id, reason: "Changed my mind", actorType: "staff", actorId: "s1", actorName: "Mark" });
    return order;
  }
  const lalamove = (cancelOrder: () => Promise<void> = async () => {}) => ({
    cancelOrder: vi.fn(cancelOrder),
    getOrder: vi.fn(async () => ({ orderId: "LL1", status: "CANCELED", shareLink: null, priceInCentavos: 9300, driverId: null })),
  }) as unknown as LalamoveClient & Record<string, ReturnType<typeof vi.fn>>;

  test("two Managers approving together: one approval, and the second is told it repeated the first", async () => {
    const order = await dispatchedWithBooking("ON_GOING");
    const service = createOrderCancellations(db as never);
    const both = await Promise.all([
      service.decide(order.id, "11111111-1111-4111-8111-111111111111", "approved", "", manager),
      service.decide(order.id, "11111111-1111-4111-8111-111111111111", "approved", "", { id: "m2", name: "Ben Cruz" }),
    ]);
    expect(both.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect((await db.select().from(orderCancellations))[0].approvalStatus).toBe("approved");
  });

  test("before pickup, Lalamove cancels the booking; its own CANCELED report afterwards does not send the Order back to packing", async () => {
    const order = await dispatchedWithBooking("ON_GOING");
    await createOrderCancellations(db as never).decide(order.id, "11111111-1111-4111-8111-111111111111", "approved", "", manager);
    const client = lalamove();
    expect(await cancelCourierBeforePickup(db as never, client, order.id)).toEqual({ outcome: "cancelled", reason: null, bookingId: "LL1" });
    expect(client.cancelOrder).toHaveBeenCalledWith("LL1");
    expect((await db.select().from(orderLalamoveBookings))[0].status).toBe("CANCELED");
    expect(await applyLalamoveEvent(db as never, client, "LL1")).toMatchObject({ released: false });
    expect((await db.select().from(orders))[0].status).toBe("dispatched");
  });

  test("an approved cancellation not yet settled blocks the no-rider release even if the booking was still before pickup", async () => {
    const order = await dispatchedWithBooking("ASSIGNING_DRIVER");
    await createOrderCancellations(db as never).decide(order.id, "11111111-1111-4111-8111-111111111111", "approved", "", manager);
    expect(await applyLalamoveEvent(db as never, lalamove(), "LL1")).toMatchObject({ released: false });
    expect((await db.select().from(orders))[0].status).toBe("dispatched");
  });

  test("the rider already picked up: Lalamove is not asked, and the approval shows why the goods come back after dispatch", async () => {
    const order = await dispatchedWithBooking("PICKED_UP");
    const client = lalamove();
    expect(await cancelCourierBeforePickup(db as never, client, order.id)).toEqual({ outcome: "refused", reason: PICKED_UP_REASON, bookingId: "LL1" });
    expect(client.cancelOrder).not.toHaveBeenCalled();
    expect((await db.select().from(orderLalamoveBookings))[0].status).toBe("PICKED_UP");
  });

  test("Lalamove refuses to cancel (the rider picked up meanwhile): the booking is kept and the reason is Lalamove's", async () => {
    const order = await dispatchedWithBooking("ON_GOING");
    const client = lalamove(async () => { throw new LalamoveError("Order already picked up", 409); });
    const result = await cancelCourierBeforePickup(db as never, client, order.id);
    expect(result).toMatchObject({ outcome: "refused", bookingId: "LL1" });
    expect(result.reason).toContain("Order already picked up");
    expect(result.reason).toContain("cancellation after dispatch");
    expect((await db.select().from(orderLalamoveBookings))[0].status).toBe("ON_GOING");
  });

  test("a manual courier has nothing to cancel", async () => {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "dispatched", fulfillmentMethod: "delivery", courier: "Grab", paidAt: new Date() }));
    expect(await cancelCourierBeforePickup(db as never, lalamove(), order.id)).toEqual({ outcome: "none", reason: null, bookingId: null });
  });
});

describe("refunds that fail", () => {
  async function paidWithGcash() {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: new Date() }));
    await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
    return order;
  }
  const input = (orderId: number) => ({ orderId, source: "cancellation" as const, sourceId: "cancel-1", amountInCentavos: 35500, approvedByName: "Ana Reyes", reason: "CANCELLATION" as const });

  test("an approval never reaches Xendit, even when it is down: the refund waits for a Manager to send it by hand", async () => {
    const order = await paidWithGcash();
    const xendit = fakeXendit({ createRefund: async () => { throw new XenditError("The operation was aborted due to timeout"); } });
    const refund = await issueRefund(deps(xendit), input(order.id));
    expect(refund).toMatchObject({ rail: "manual", status: "pending", failureReason: null });
    expect(xendit.createRefund).not.toHaveBeenCalled();
    expect((await db.select().from(orders))[0].status).toBe("cancelled");
  });

  test("Xendit refuses a GCash refund, then a Manager switches it to a payout: the Customer gets the account link, and it is paid under a new key", async () => {
    const order = await paidWithGcash();
    // An older refund made through Xendit before 2026-12-13, which Xendit refused.
    const [refused] = await db.insert(orderRefunds).values({ id: "ref_old", orderId: order.id, customerId: "c1", source: "cancellation", sourceId: "cancel-1", amountInCentavos: 35500,
      rail: "xendit-refund", status: "failed", xenditInvoiceId: "inv_1", failureReason: "ACCOUNT_ACCESS_BLOCKED", approvedByName: "Ana Reyes" }).returning();

    const switched = await switchToPayout(deps(fakeXendit()), refused.id);
    expect(switched).toMatchObject({ status: "waiting-destination", rail: "xendit-payout", failureReason: null, xenditId: null, retryCount: 1 });
    expect(mails.at(-1)).toEqual({ kind: "refund-need-account", refundId: refused.id });
    await expect(switchToPayout(deps(fakeXendit()), refused.id)).rejects.toThrow(/Only a failed GCash or Maya refund/);

    const xendit = fakeXendit();
    const sent = await giveRefundDestination(deps(xendit), "c1", refused.id, { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", bankName: null });
    expect(sent).toMatchObject({ status: "pending", rail: "xendit-payout", payoutChannel: "PH_GCASH" });
    expect(xendit.createPayout).toHaveBeenCalledWith(expect.objectContaining({ refundId: refused.id, idempotencyKey: `${refused.id}-r1`, amountInCentavos: 35500 }));
  });

  test("only a failed e-wallet refund can be switched", async () => {
    const order = await paidWithGcash();
    const [pending] = await db.insert(orderRefunds).values({ id: "ref_old", orderId: order.id, customerId: "c1", source: "cancellation", sourceId: "cancel-1", amountInCentavos: 35500,
      rail: "xendit-refund", status: "pending", xenditInvoiceId: "inv_1", approvedByName: "Ana Reyes" }).returning();
    await expect(switchToPayout(deps(fakeXendit()), pending.id)).rejects.toThrow(/Only a failed GCash or Maya refund/);
    await db.update(orderRefunds).set({ status: "failed", rail: "xendit-payout" }).where(eq(orderRefunds.id, pending.id));
    await expect(switchToPayout(deps(fakeXendit()), pending.id)).rejects.toThrow(/Only a failed GCash or Maya refund/);
  });
});

describe("a bank refund with no account given", () => {
  async function waitingFor(days: number) {
    let order;
    ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: new Date(), paymentMethod: "bank-transfer" }));
    const now = new Date("2026-12-20T00:00:00Z");
    await db.insert(orderRefunds).values({ id: "ref_1", orderId: order.id, customerId: "c1", source: "cancellation", sourceId: "cancel-1", amountInCentavos: 35500,
      rail: "xendit-payout", status: "waiting-destination", approvedByName: "Ana Reyes", updatedAt: new Date(now.getTime() - days * DAY) });
    return { order, now };
  }
  function sender() {
    const claimed = new Set<string>();
    const sent: ReminderKind[] = [];
    const send = async (kind: ReminderKind, refund: { id: string }) => {
      const key = `${kind}:${refund.id}`;
      if (claimed.has(key)) return "skipped" as const;
      claimed.add(key); sent.push(kind);
      return "sent" as const;
    };
    return { send, sent };
  }

  test("before 3 days nothing is sent", async () => {
    const { now } = await waitingFor(2.5);
    const { send, sent } = sender();
    expect(await remindWaitingRefunds(db as never, send, now)).toEqual({ reminded: 0, tickets: 0 });
    expect(sent).toEqual([]);
  });

  test("at 3 days the account email goes again, once", async () => {
    const { now } = await waitingFor(3.2);
    const { send, sent } = sender();
    expect(await remindWaitingRefunds(db as never, send, now)).toEqual({ reminded: 1, tickets: 0 });
    expect(await remindWaitingRefunds(db as never, send, now)).toEqual({ reminded: 0, tickets: 0 });
    expect(sent).toEqual(["refund-account-reminder-3d"]);
  });

  test("at 7 days the second reminder goes; the money is still waiting, never expired", async () => {
    const { now } = await waitingFor(7.1);
    const { send, sent } = sender();
    await remindWaitingRefunds(db as never, send, now);
    expect(sent).toEqual(["refund-account-reminder-7d"]);
    expect((await db.select().from(orderRefunds))[0].status).toBe("waiting-destination");
  });

  test("at 14 days one unclaimed, high-priority Ticket opens for the team, and a later run opens no second", async () => {
    const { order, now } = await waitingFor(14.5);
    const { send } = sender();
    expect(await remindWaitingRefunds(db as never, send, now)).toEqual({ reminded: 1, tickets: 1 });
    expect(await remindWaitingRefunds(db as never, send, now)).toEqual({ reminded: 0, tickets: 0 });
    const opened = await db.select().from(tickets);
    expect(opened).toEqual([expect.objectContaining({ orderId: order.id, customerId: "c1", subject: accountTicketSubject(order.id), priority: "high", status: "open", claimedById: null, category: "Payment Issue" })]);
    const [message] = await db.select().from(ticketMessages);
    expect(message).toMatchObject({ sender: "staff" });
    expect(message.body).toContain("doesn't expire");
  });
});
