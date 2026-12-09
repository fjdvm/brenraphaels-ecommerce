import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { customers, products, sizes } from "../lib/db/schema";
import { listCustomerCancelRequests } from "../lib/orders/cancel-requests";
import { CancelModeChangedError, createOrderStore, PackingStartedError, type OrderStore } from "../lib/orders/orders";
import { createStockReservations } from "../lib/orders/stock-reservations";
import { createTestDatabase } from "./helpers/test-database";

vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail: vi.fn(async () => {}) }, sender: "shop@example.com" }),
  requiredEnvironment: () => "https://shop.example.com",
}));

let client: PGlite;
const staff = { staffId: "ana", staffName: "Ana" };

beforeEach(async () => {
  client = await createTestDatabase();
  const db = drizzle(client);
  await db.insert(customers).values([
    { id: "customer-1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe", email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false },
    { id: "customer-2", firstName: "Joe", lastName: "Roe", fullName: "Joe Roe", email: "joe@example.com", contactNumber: "09170000000", marketingOptIn: false },
  ]);
  await db.insert(products).values({ slug: "ube-jam", name: "Ube Jam", description: "Ube jam." });
  await db.insert(sizes).values({ productSlug: "ube-jam", label: "250g", priceInCentavos: 21900, available: true });
});
afterEach(async () => { await client.close(); });

async function order(status = "placed", method = "cash-on-delivery") {
  const row = await client.query<{ id: number }>(
    "insert into orders (customer_id, fulfillment_method, payment_method, status, subtotal_in_centavos) values ('customer-1','pickup',$1,$2,21900) returning id", [method, status]);
  return row.rows[0].id;
}
const statusOf = async (id: number) => (await client.query<{ status: string }>("select status from orders where id=$1", [id])).rows[0].status;
const requestStatus = async (id: string) => (await client.query<{ status: string }>("select status from order_cancel_requests where id=$1", [id])).rows[0].status;

/** The Customer's Cancel on a To ship Order: a request that waits for a Manager. */
async function request(store: OrderStore, customerId: string, orderId: number, reason: string) {
  const outcome = await store.cancelByCustomer(customerId, orderId, reason);
  if (outcome.outcome !== "requested") throw new Error(`Expected a request, got ${outcome.outcome}`);
  return { requestId: outcome.requestId, replayed: outcome.replayed };
}

describe("a Customer's Cancel in To pay", () => {
  test.each([
    ["placed", "cash-on-delivery"],
    ["placed", "gcash"],
    ["confirmed", "gcash"],
    ["awaiting payment", "maya"],
  ])("cancels a %s %s Order at once, with the Customer's reason, and tells them", async (status, method) => {
    const store = createOrderStore(drizzle(client)), id = await order(status, method);
    const outcome = await store.cancelByCustomer("customer-1", id, "  I ordered by mistake ");
    expect(outcome).toMatchObject({ outcome: "cancelled", order: { id, status: "cancelled", cancelReason: "I ordered by mistake" } });
    expect(await statusOf(id)).toBe("cancelled");
    expect((await client.query("select 1 from order_cancel_requests where order_id=$1", [id])).rowCount).toBe(0);
    const note = await client.query<{ type: string }>("select type from customer_notifications where order_id=$1", [id]);
    expect(note.rows.map((row) => row.type)).toEqual(["order.cancelled"]);
    const audit = await client.query<{ payload: { action: string; actor: { type: string } } }>("select payload from stock_outbox where kind='audit'");
    expect(audit.rows.map((row) => row.payload)).toContainEqual(expect.objectContaining({ action: "order.cancelled", actor: expect.objectContaining({ type: "customer" }) }));
  });

  test("closes a request left waiting from before the rule", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("placed");
    await client.query("insert into order_cancel_requests (id, order_id, reason, requested_by_id, requested_by_name) values ('11111111-1111-4111-8111-111111111111', $1, 'Old ask', 'customer-1', 'Jane Doe')", [id]);
    await store.cancelByCustomer("customer-1", id, "Changed my mind");
    expect(await requestStatus("11111111-1111-4111-8111-111111111111")).toBe("approved");
  });

  test("a payment that landed first turns the Cancel into a request for a Manager", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed", "gcash");
    await client.query("update orders set status='paid', paid_at=now() where id=$1", [id]);
    const outcome = await store.cancelByCustomer("customer-1", id, "Changed my mind");
    expect(outcome).toMatchObject({ outcome: "requested", replayed: false });
    expect(await statusOf(id)).toBe("paid");
  });
});

describe("a Cancel from a stale tab (two tabs open)", () => {
  test("a second request finds the first: nothing new is saved, no second notice or email", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("paid", "gcash");
    const first = await store.cancelByCustomer("customer-1", id, "Changed my mind", "request");
    const again = await store.cancelByCustomer("customer-1", id, "Changed my mind", "request");
    expect(first).toMatchObject({ outcome: "requested", replayed: false });
    expect(again).toMatchObject({ outcome: "requested", replayed: true, requestId: first.outcome === "requested" ? first.requestId : "" });
    expect((await client.query("select 1 from order_cancel_requests where order_id=$1", [id])).rowCount).toBe(1);
    expect((await client.query("select 1 from customer_notifications where order_id=$1", [id])).rowCount).toBe(1);
    expect((await client.query("select 1 from stock_outbox where kind='email' and key like 'cancel-request:%'")).rowCount).toBe(1);
  });

  test("a Cancel confirmed as instant is not turned into a request once a payment landed", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed", "gcash");
    await client.query("update orders set status='paid', paid_at=now() where id=$1", [id]);
    await expect(store.cancelByCustomer("customer-1", id, "Changed my mind", "instant")).rejects.toBeInstanceOf(CancelModeChangedError);
    expect((await client.query("select 1 from order_cancel_requests where order_id=$1", [id])).rowCount).toBe(0);
    expect(await statusOf(id)).toBe("paid");
  });

  test("a stale tab cancelling an Order already cancelled changes nothing", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("placed");
    await store.cancelByCustomer("customer-1", id, "Changed my mind", "instant");
    await expect(store.cancelByCustomer("customer-1", id, "Changed my mind", "instant")).rejects.toThrow();
    expect(await statusOf(id)).toBe("cancelled");
  });
});

describe("a Customer's cancellation request in To ship", () => {
  test("is only a request: the Order stays as it is until a Manager approves", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed");
    const { requestId, replayed } = await request(store, "customer-1", id, "Wrong address");
    expect(replayed).toBe(false);
    expect(await statusOf(id)).toBe("confirmed");
    expect(await requestStatus(requestId)).toBe("waiting");
  });

  test("needs a reason, works only on the Customer's own Order, covers paid Orders, and never To receive", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("paid", "gcash");
    await expect(request(store, "customer-1", id, "  ")).rejects.toThrow(/why you are cancelling/);
    await expect(request(store, "customer-2", id, "Mine now")).rejects.toThrow("Order was not found.");
    await expect(request(store, "customer-1", id, "Changed my mind")).resolves.toMatchObject({ replayed: false });
    for (const status of ["dispatched", "ready for pickup", "delivered", "collected", "received", "cancelled"]) {
      await expect(store.cancelByCustomer("customer-1", await order(status), "Changed my mind")).rejects.toThrow(/not a legal transition/);
    }
  });

  test("a second ask while one is waiting returns the same request", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("paid", "gcash");
    const first = await request(store, "customer-1", id, "Changed my mind");
    const again = await request(store, "customer-1", id, "Changed my mind");
    expect(again).toEqual({ requestId: first.requestId, replayed: true });
  });

  test("freezes the Order until a Manager decides: Staff cannot pack, ship or cancel it another way", async () => {
    const store = createOrderStore(drizzle(client));
    const cod = await order("confirmed");
    await request(store, "customer-1", cod, "Changed my mind");
    await expect(store.advance(cod, { status: "preparing", ...staff })).rejects.toThrow(/cancellation request is waiting/);
    await expect(store.advance(cod, { status: "cancelled", cancelReason: "Out of stock" })).rejects.toThrow(/cancellation request is waiting/);
    // A request left waiting from before packing started (the window closes at packing, epic-crms#914).
    const packed = await order("preparing", "gcash");
    await client.query("insert into order_cancel_requests (id, order_id, reason, requested_by_id, requested_by_name) values ('33333333-3333-4333-8333-333333333333', $1, 'Changed my mind', 'customer-1', 'Jane Doe')", [packed]);
    await expect(store.advance(packed, { status: "ready for pickup" })).rejects.toThrow(/cancellation request is waiting/);
    expect(await statusOf(cod)).toBe("confirmed");
    expect(await statusOf(packed)).toBe("preparing");
  });

  test("approving cancels the Order with the Customer's reason and closes the request, once", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed");
    const { requestId } = await request(store, "customer-1", id, "Wrong address");
    const cancelled = await store.advance(id, { status: "cancelled", cancelReason: "Wrong address", cancelRequestId: requestId, ...staff });
    expect(cancelled).toMatchObject({ status: "cancelled", cancelReason: "Wrong address" });
    expect(await requestStatus(requestId)).toBe("approved");
    const decided = await client.query<{ decided_by_name: string }>("select decided_by_name from order_cancel_requests where id=$1", [requestId]);
    expect(decided.rows[0].decided_by_name).toBe("Ana");
    await expect(store.advance(id, { status: "cancelled", cancelReason: "Wrong address", cancelRequestId: requestId, ...staff })).rejects.toThrow();
  });

  test("declining needs a reason, keeps the Order, unfreezes it, and lets the Customer ask again", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed");
    const { requestId } = await request(store, "customer-1", id, "Changed my mind");
    await expect(store.declineCancel(id, requestId, "  ", staff)).rejects.toThrow(/reason/);
    await expect(store.declineCancel(id, requestId, "Already packed", staff)).resolves.toEqual({ replayed: false });
    await expect(store.declineCancel(id, requestId, "Already packed", staff)).resolves.toEqual({ replayed: true });
    expect(await statusOf(id)).toBe("confirmed");
    await expect(store.advance(id, { status: "preparing", ...staff })).resolves.toMatchObject({ status: "preparing" });
    const note = await client.query("select 1 from customer_notifications where order_id=$1 and type='order.cancel-declined'", [id]);
    expect(note.rowCount).toBe(1);
    const other = await order("confirmed");
    const first = await request(store, "customer-1", other, "Changed my mind");
    await store.declineCancel(other, first.requestId, "No", staff);
    const next = await request(store, "customer-1", other, "Please, wrong address");
    expect(next.requestId).not.toBe(first.requestId);
    expect(next.replayed).toBe(false);
  });

  test("the Customer can withdraw a waiting request, and the Order carries on", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed");
    const { requestId } = await request(store, "customer-1", id, "Changed my mind");
    await expect(store.withdrawCancel("customer-2", id)).rejects.toThrow("Order was not found.");
    await store.withdrawCancel("customer-1", id);
    expect(await requestStatus(requestId)).toBe("withdrawn");
    await expect(store.withdrawCancel("customer-1", id)).rejects.toThrow(/no waiting cancellation request/);
    await expect(store.advance(id, { status: "preparing", ...staff })).resolves.toMatchObject({ status: "preparing" });
  });

  // epic-crms#914: the window closes when packing starts; the Customer is told to contact us instead.
  test.each([["preparing", false], ["paid", true]] as const)("is refused once packing has started (%s), with Contact us", async (status, startedOnly) => {
    const store = createOrderStore(drizzle(client)), id = await order(status, "gcash");
    if (startedOnly) await client.query("update orders set packing_started_at = now() where id=$1", [id]);
    await expect(store.cancelByCustomer("customer-1", id, "Changed my mind")).rejects.toBeInstanceOf(PackingStartedError);
    await expect(store.cancelByCustomer("customer-1", id, "Changed my mind")).rejects.toThrow(/Packing has started.*Contact us/);
    expect((await client.query("select 1 from order_cancel_requests where order_id=$1", [id])).rowCount).toBe(0);
    expect(await statusOf(id)).toBe(status);
  });

  test("a Customer's request and Staff packing at the same moment: exactly one wins (epic-crms#914)", async () => {
    for (let round = 0; round < 5; round += 1) {
      const store = createOrderStore(drizzle(client)), id = await order("paid", "gcash");
      const [asked, packed] = await Promise.allSettled([
        store.cancelByCustomer("customer-1", id, "Changed my mind"),
        store.advance(id, { status: "preparing", ...staff }),
      ]);
      const waiting = (await client.query("select 1 from order_cancel_requests where order_id=$1 and status='waiting'", [id])).rowCount;
      const started = (await client.query<{ s: Date | null }>("select packing_started_at as s from orders where id=$1", [id])).rows[0].s;
      // Either the request is waiting and packing never started, or packing started and the request was refused.
      if (asked.status === "fulfilled") {
        expect(waiting).toBe(1);
        expect(started).toBeNull();
        expect(packed.status).toBe("rejected");
      } else {
        expect(asked.reason).toBeInstanceOf(PackingStartedError);
        expect(waiting).toBe(0);
        expect(started).not.toBeNull();
      }
    }
  });

  test("a request emails the Customer that it was received, and a decline emails the reason (epic-crms#914)", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("paid", "gcash");
    const { requestId } = await request(store, "customer-1", id, "Changed my mind");
    await request(store, "customer-1", id, "Changed my mind");
    await store.declineCancel(id, requestId, "Your order already left the kitchen", staff);
    await store.declineCancel(id, requestId, "Your order already left the kitchen", staff);
    const emails = await client.query<{ key: string; payload: { to: string; title: string; body: string } }>("select key, payload from stock_outbox where kind='email' order by key");
    expect(emails.rows).toEqual([
      { key: `cancel-request:${requestId}:declined-email`, payload: expect.objectContaining({ to: "jane@example.com", title: `Your request to cancel Order #${id} was declined`, body: expect.stringContaining("Your order already left the kitchen") }) },
      { key: `cancel-request:${requestId}:received-email`, payload: expect.objectContaining({ to: "jane@example.com", title: `We received your request to cancel Order #${id}` }) },
    ]);
    expect(emails.rows[0].payload.body).not.toContain("Ana");
  });

  test("the Customer's list shows the latest request per Order and nobody else's", async () => {
    const store = createOrderStore(drizzle(client)), id = await order("confirmed");
    const first = await request(store, "customer-1", id, "Changed my mind");
    await store.declineCancel(id, first.requestId, "Already packed", staff);
    await request(store, "customer-1", id, "Really sure");
    const mine = await listCustomerCancelRequests(drizzle(client), "customer-1");
    expect(mine.get(id)).toMatchObject({ status: "waiting", reason: "Really sure" });
    expect((await listCustomerCancelRequests(drizzle(client), "customer-2")).size).toBe(0);
  });

  test("payment-window expiry still cancels the Order and closes the waiting request", async () => {
    const db = drizzle(client), id = await order("confirmed", "gcash");
    await client.query("update orders set confirmed_at = '2026-11-01T00:00:00Z', payment_deadline_at = '2026-11-02T00:00:00Z' where id=$1", [id]);
    // A request from before the To pay rule, still waiting.
    const requestId = "22222222-2222-4222-8222-222222222222";
    await client.query("insert into order_cancel_requests (id, order_id, reason, requested_by_id, requested_by_name) values ($1, $2, 'Changed my mind', 'customer-1', 'Jane Doe')", [requestId, id]);
    const stock = { productForSize: async () => "p1", move: async () => "released" } as never;
    expect(await createStockReservations(db, stock).expire(new Date("2026-11-02T00:00:01Z"))).toBe(1);
    expect(await statusOf(id)).toBe("cancelled");
    expect(await requestStatus(requestId)).toBe("approved");
  });
});
