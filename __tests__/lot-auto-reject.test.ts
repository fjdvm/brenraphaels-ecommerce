import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, expect, test } from "vitest";

import { createTestDatabase } from "./helpers/test-database";
import { customerNotifications, customers, orderLines, orderReturnHistory, orderReturnItems, orderReturns, orders, stockReservations } from "../lib/db/schema";
import { createLotAutoReject, lotRejectionReason } from "../lib/returns/lot-auto-reject";
import { createReturnStore } from "../lib/returns/returns";
import type { ImsLots } from "../lib/returns/return-lots";

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });

/** IMS: UBE-1 holds product 13 (Ube Jam), UBH-1 holds product 14 (Halaya tub). */
function ims(down = false): ImsLots {
  return {
    async check(lotCode, productId) {
      if (down) throw new Error("IMS down");
      const lots: Record<string, number> = { "UBE-1": 13, "UBH-1": 14 };
      if (!(lotCode in lots)) return { found: false, matchesProduct: false };
      return { found: true, matchesProduct: lots[lotCode] === productId };
    },
    async writeOff() { throw new Error("not used"); },
  };
}

async function fixture(codes: [string | null, string | null], status: "requested" | "approved" = "requested") {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({ customerId: "c1", status: "delivered", fulfillmentMethod: "delivery", paymentMethod: "gcash",
    subtotalInCentavos: 50000, deliveryFeeInCentavos: 0, deliveredAt: new Date() }).returning();
  const [jam, halaya] = await db.insert(orderLines).values([
    { orderId: order.id, productName: "Ube Jam", sizeLabel: "200g", priceInCentavos: 21900, quantity: 1 },
    { orderId: order.id, productName: "Halaya tub", sizeLabel: "L", priceInCentavos: 14000, quantity: 2 },
  ]).returning();
  await db.insert(stockReservations).values({ id: "orig", customerId: "c1", customerName: "Maria Santos", orderId: order.id, state: "placed", lines: [
    { lineId: "size-3", productId: 13, quantity: 1, sizeId: 3, cartLineId: 1, priceInCentavos: 21900, orderLineId: jam.id, deducted: true },
    { lineId: "size-4", productId: 14, quantity: 2, sizeId: 4, cartLineId: 2, priceInCentavos: 14000, orderLineId: halaya.id, deducted: true },
  ] });
  const [ret] = await db.insert(orderReturns).values({ orderId: order.id, reason: "spoiled", amountInCentavos: 49900, status, preferredResolution: "refund" }).returning();
  await db.insert(orderReturnItems).values([
    { returnId: ret.id, orderLineId: jam.id, productName: "Ube Jam", sizeLabel: "200g", quantity: 1, priceInCentavos: 21900, lotCode: codes[0] },
    { returnId: ret.id, orderLineId: halaya.id, productName: "Halaya tub", sizeLabel: "L", quantity: 2, priceInCentavos: 14000, lotCode: codes[1] },
  ]);
  const stored = async () => (await db.select().from(orderReturns).where(eq(orderReturns.id, ret.id)))[0];
  const history = () => db.select().from(orderReturnHistory).where(eq(orderReturnHistory.returnId, ret.id));
  const notices = () => db.select().from(customerNotifications).where(eq(customerNotifications.orderId, order.id));
  return { db, ret, stored, history, notices };
}

test("a lot code IMS does not have rejects the Return at once, as the Lot check, with a notice for the Customer", async () => {
  const { db, ret, stored, history, notices } = await fixture(["UBE-1", "NOPE-9"]);
  const outcome = await createLotAutoReject(db, ims()).run(ret.id);

  expect(outcome.rejected).toBe(true);
  const row = await stored();
  expect(row.status).toBe("declined");
  expect(row.declineReason).toBe(lotRejectionReason([{ productName: "Halaya tub", lotCode: "NOPE-9", result: "not-found" }]));
  expect(row.declineReason).toContain("Halaya tub: lot code NOPE-9 is not in our records.");
  expect(await history()).toMatchObject([{ status: "declined", actorType: "system", actorId: "lot-check", actorName: "Lot check" }]);
  expect((await notices()).map((n) => n.type)).toEqual(["return.declined"]);
  expect(outcome.rejected && outcome.audit).toMatchObject({
    action: "return.declined", actor: { type: "system", id: "lot-check" }, idempotency_key: `return:${ret.id}:lot-check-declined`,
  });
});

test("a lot code holding another product rejects the Return", async () => {
  const { db, ret, stored } = await fixture(["UBH-1", "UBH-1"]);
  expect((await createLotAutoReject(db, ims()).run(ret.id)).rejected).toBe(true);
  expect((await stored()).declineReason).toContain("Ube Jam: lot code UBH-1 belongs to a different product.");
});

test("matching lot codes leave the Return waiting for a Manager", async () => {
  const { db, ret, stored, history } = await fixture(["UBE-1", "UBH-1"]);
  expect((await createLotAutoReject(db, ims()).run(ret.id)).rejected).toBe(false);
  expect((await stored()).status).toBe("requested");
  expect(await history()).toHaveLength(0);
});

test("IMS down, or an item without a lot code, leaves the Return waiting", async () => {
  const down = await fixture(["NOPE-1", "NOPE-2"]);
  expect((await createLotAutoReject(down.db, ims(true)).run(down.ret.id)).rejected).toBe(false);
  expect((await down.stored()).status).toBe("requested");

  const missing = await fixture([null, "UBH-1"]);
  expect((await createLotAutoReject(missing.db, ims()).run(missing.ret.id)).rejected).toBe(false);
  expect((await missing.stored()).status).toBe("requested");
});

test("only a Return still Pending Review is rejected; a second run changes nothing", async () => {
  const approved = await fixture(["NOPE-1", "UBH-1"], "approved");
  expect((await createLotAutoReject(approved.db, ims()).run(approved.ret.id)).rejected).toBe(false);
  expect((await approved.stored()).status).toBe("approved");

  const { db, ret, history } = await fixture(["NOPE-1", "UBH-1"]);
  await createLotAutoReject(db, ims()).run(ret.id);
  expect((await createLotAutoReject(db, ims()).run(ret.id)).rejected).toBe(false);
  expect(await history()).toHaveLength(1);
});

test("the Lot check may only reject: it cannot approve or refund", async () => {
  const { db, ret } = await fixture(["UBE-1", "UBH-1"]);
  await expect(createReturnStore(db).transition(ret.id, { type: "system", id: "lot-check", name: "Lot check" }, { status: "approved" }))
    .rejects.toThrow("not allowed");
});
