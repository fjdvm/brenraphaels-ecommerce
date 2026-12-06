import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createTestDatabase } from "./helpers/test-database";
import { customers, orderLines, orderReturnItems, orderReturns, orders, stockReservations } from "../lib/db/schema";
import { createReturnLots, ImsRefusal, type ImsLots } from "../lib/returns/return-lots";
import { creomsReturnCredential, mintCreomsCredential } from "../lib/orders/creoms-credential";

const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
beforeEach(() => vi.stubEnv("CREOMS_SERVICE_SECRET", "k".repeat(40)));
afterEach(async () => { vi.unstubAllEnvs(); for (const client of clients.splice(0)) await client.close(); });
const staff = { staffId: "maria", staffName: "Maria Manager" };

/** IMS as the storefront sees it: UBE-261205-02 holds product 13, UBH-1 holds product 14. */
function fakeIms(refuse?: string) {
  const sent: Parameters<ImsLots["writeOff"]>[0][] = [];
  const ims: ImsLots = {
    async check(lotCode, productId) {
      const lots: Record<string, number> = { "UBE-261205-02": 13, "UBH-1": 14 };
      if (!(lotCode in lots)) return { found: false, matchesProduct: false };
      return { found: true, matchesProduct: lots[lotCode] === productId, expiryDate: "2027-05-13", quantityRemaining: 56 };
    },
    async writeOff(body) {
      if (refuse) throw new ImsRefusal(refuse);
      sent.push(body);
      return { number: "SWO-2026-0010" };
    },
  };
  return { ims, sent };
}

async function fixture(status: "refunded" | "requested" | "declined" = "refunded") {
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
  const [ret] = await db.insert(orderReturns).values({ orderId: order.id, reason: "spoiled", amountInCentavos: 49900, status,
    preferredResolution: "refund", finalResolution: "refund", goodsRequired: false }).returning();
  await db.insert(orderReturnItems).values([
    { returnId: ret.id, orderLineId: jam.id, productName: "Ube Jam", sizeLabel: "200g", quantity: 1, priceInCentavos: 21900, lotCode: "UBE-261205-02" },
    { returnId: ret.id, orderLineId: halaya.id, productName: "Halaya tub", sizeLabel: "L", quantity: 2, priceInCentavos: 14000, lotCode: "UBE-261205-02" },
  ]);
  database.get.mockReturnValue(db);
  const rows = () => db.select().from(orderReturnItems).where(eq(orderReturnItems.returnId, ret.id)).orderBy(orderReturnItems.orderLineId);
  return { db, ret, jam, halaya, rows };
}

test("checks each item's lot code against IMS for its own product", async () => {
  const { ret, jam, halaya } = await fixture();
  const { ims } = fakeIms();
  expect(await createReturnLots(drizzleOf(), ims).check(ret.id)).toMatchObject([
    { orderLineId: jam.id, lotCode: "UBE-261205-02", result: "found", expiryDate: "2027-05-13", quantityRemaining: 56 },
    { orderLineId: halaya.id, lotCode: "UBE-261205-02", result: "other-product" },
  ]);
});

test("Staff correct a lot code before the decision; a decided Return's codes cannot change", async () => {
  const { ret, halaya, rows } = await fixture("requested");
  const service = createReturnLots(drizzleOf(), fakeIms().ims);
  expect(await service.changeLotCodes(ret.id, { items: [{ orderLineId: halaya.id, lotCode: "ubh-1" }], ...staff }))
    .toEqual({ id: ret.id, changed: [{ orderLineId: halaya.id, from: "UBE-261205-02", to: "UBH-1" }], changedBy: "Maria Manager" });
  expect((await rows())[1].lotCode).toBe("UBH-1");
  await expect(service.changeLotCodes(ret.id, { items: [{ orderLineId: halaya.id, lotCode: "<b>" }], ...staff })).rejects.toThrow();

  const declined = await fixture("declined");
  await expect(createReturnLots(drizzleOf(), fakeIms().ims).changeLotCodes(declined.ret.id, { items: [{ orderLineId: declined.halaya.id, lotCode: "UBH-1" }], ...staff }))
    .rejects.toThrow("A declined Return's lot codes can no longer change.");
});

test("a refused write-off is saved on the items; after fixing the lot code the retry opens one write-off for both", async () => {
  const { ret, jam, halaya, rows } = await fixture();
  const refused = createReturnLots(drizzleOf(), fakeIms("Lot UBE-261205-02 is not Halaya tub L.").ims);
  const failed = await refused.writeOff(ret.id, staff);
  expect(failed.map(item => [item.state, item.error])).toEqual([["failed", "Lot UBE-261205-02 is not Halaya tub L."], ["failed", "Lot UBE-261205-02 is not Halaya tub L."]]);
  expect((await rows()).map(row => row.imsWriteOffState)).toEqual(["failed", "failed"]);

  const { ims, sent } = fakeIms();
  const service = createReturnLots(drizzleOf(), ims);
  await service.changeLotCodes(ret.id, { items: [{ orderLineId: halaya.id, lotCode: "UBH-1" }], ...staff });
  expect(await service.writeOff(ret.id, staff)).toEqual([
    { orderLineId: jam.id, state: "sent", number: "SWO-2026-0010", error: null },
    { orderLineId: halaya.id, state: "sent", number: "SWO-2026-0010", error: null },
  ]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    sourceRef: `creoms-return:${ret.id}:${[jam.id, halaya.id].sort((a, b) => a - b).join("-")}`, requestedByName: "Maria Manager",
    lines: [
      { productId: 13, lotCode: "UBE-261205-02", quantity: 1, reason: "spoiled", orderLineId: String(jam.id) },
      { productId: 14, lotCode: "UBH-1", quantity: 2, reason: "spoiled", orderLineId: String(halaya.id) },
    ],
  });
  expect((await rows()).map(row => [row.imsWriteOffState, row.imsWriteOffNumber])).toEqual([["sent", "SWO-2026-0010"], ["sent", "SWO-2026-0010"]]);

  // Nothing left to send, and a written-off item's lot code is locked.
  await service.writeOff(ret.id, staff);
  expect(sent).toHaveLength(1);
  await expect(service.changeLotCodes(ret.id, { items: [{ orderLineId: jam.id, lotCode: "X-1" }], ...staff })).rejects.toThrow(/written off/);
});

test("a declined Return is never written off", async () => {
  const { ret } = await fixture("declined");
  const { ims, sent } = fakeIms();
  await expect(createReturnLots(drizzleOf(), ims).writeOff(ret.id, staff)).rejects.toThrow("A declined Return cannot be written off.");
  expect(sent).toHaveLength(0);
});

test("the internal routes need CREOMS's credential", async () => {
  const { ret } = await fixture();
  const { GET } = await import("../app/api/internal/returns/[id]/lot-check/route");
  const { POST } = await import("../app/api/internal/returns/[id]/lot-codes/route");
  const params = { params: Promise.resolve({ id: String(ret.id) }) };
  expect((await GET(new Request("https://shop.test/x"), params as never)).status).toBe(401);
  expect((await POST(new Request("https://shop.test/x", { method: "POST", body: "{}" }), params as never)).status).toBe(401);
  const token = mintCreomsCredential(creomsReturnCredential);
  const bad = await POST(new Request("https://shop.test/x", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ items: [], ...staff }) }), params as never);
  expect(bad.status).toBe(400);
});

function drizzleOf() { return database.get(); }
