import type { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { failedDeliveries, orderCancellations, orderLines, orderLossWriteOffs, orders, stockReservations } from "../lib/db/schema";
import { createOrderCancellations } from "../lib/orders/cancellations";
import { createLossWriteOffs } from "../lib/orders/loss-write-offs";
import { mintCreomsCredential } from "../lib/orders/creoms-credential";
import { ImsRefusal, type ImsLots } from "../lib/returns/return-lots";
import type { ShopStock } from "../lib/orders/stock";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));

let client: PGlite;
let db: TestDb;
beforeEach(async () => { client = await createTestDatabase(); vi.stubEnv("CREOMS_SERVICE_SECRET", "k".repeat(40)); });
afterEach(async () => { vi.unstubAllEnvs(); await client.close(); });

const staff = { staffId: "m1", staffName: "Ana Reyes" };
const stock = { move: vi.fn(async () => "added_back") } as unknown as ShopStock;

/** IMS as the storefront sees it: idempotent by sourceRef, and down or refusing on demand. */
function fakeIms() {
  const sent: Parameters<ImsLots["writeOff"]>[0][] = [];
  const numbers = new Map<string, string>();
  const state = { down: false, refuse: null as string | null };
  const ims: ImsLots = {
    async check() { return { found: false, matchesProduct: false }; },
    async writeOff(body) {
      if (state.down) throw new Error("IMS write-off failed: 503");
      if (state.refuse) throw new ImsRefusal(state.refuse);
      sent.push(body);
      if (!numbers.has(body.sourceRef)) numbers.set(body.sourceRef, `SWO-2026-${String(numbers.size + 1).padStart(4, "0")}`);
      return { number: numbers.get(body.sourceRef)! };
    },
  };
  return { ims, sent, numbers, state };
}

/** A dispatched GCash Delivery Order with two packed lines and an approved cancellation. */
async function seed(options: { failed?: "write-off" | "restock" | "none" } = {}) {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "dispatched", fulfillmentMethod: "delivery", paidAt: new Date(), deliveryFeeInCentavos: 9000 }));
  database.get.mockReturnValue(db);
  const [jam, halaya] = await db.insert(orderLines).values([
    { orderId: order.id, productName: "Ube Jam", sizeLabel: "250g", priceInCentavos: 21900, quantity: 1 },
    { orderId: order.id, productName: "Halaya tub", sizeLabel: "L", priceInCentavos: 14000, quantity: 2 },
  ]).returning();
  const disposed = options.failed === "write-off" || options.failed === "restock";
  await db.insert(stockReservations).values({ id: "res-7", customerId: "c1", customerName: "Maria Santos", orderId: order.id, state: "placed", lines: [
    { lineId: "size-3", productId: 13, quantity: 1, sizeId: 3, cartLineId: 1, priceInCentavos: 21900, orderLineId: jam.id, deducted: true, ...(disposed ? { released: true } : {}) },
    { lineId: "size-4", productId: 14, quantity: 2, sizeId: 4, cartLineId: 2, priceInCentavos: 14000, orderLineId: halaya.id, deducted: true, ...(disposed ? { released: true } : {}) },
  ] });
  if (options.failed) {
    await db.insert(failedDeliveries).values({ id: "6c1f2d0e-8a59-4b0e-9e1a-1f1c2b3d4e5f", orderId: order.id, reason: "Damaged in transit", nextStep: "request-cancellation",
      customerMessage: "Sorry", staffId: "s1", staffName: "Mark Staff", ...(disposed ? { disposition: options.failed, disposedAt: new Date() } : {}) });
  }
  await db.insert(orderCancellations).values({ id: "7a2c1f2d-0e8a-4b0e-9e1a-1f1c2b3d4e5f", orderId: order.id, reason: "Failed delivery",
    actorType: "staff", actorId: "s1", actorName: "Mark Staff", approvalStatus: "approved" });
  return { order, jam, halaya };
}

const settle = (orderId: number, stockOutcome: "restock" | "write-off", lossReason: string | null = null) =>
  createOrderCancellations(db as never, stock).settle(orderId, {
    action: "settle", requestId: "7a2c1f2d-0e8a-4b0e-9e1a-1f1c2b3d4e5f", stockOutcome, refundMethod: "gcash", refundProofFileId: null, lossReason, ...staff,
  });
const rows = () => db.select().from(orderLossWriteOffs).orderBy(orderLossWriteOffs.lineId);

test("a failed delivery written off at inspection opens one IMS write-off per line, from the Order's reservation", async () => {
  const { order, jam } = await seed({ failed: "write-off" });
  const { ims, sent } = fakeIms();
  await settle(order.id, "write-off");
  const views = await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");

  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatchObject({
    sourceRef: "company-loss:7a2c1f2d-0e8a-4b0e-9e1a-1f1c2b3d4e5f:size-3", requestedByName: "Ana Reyes",
    lines: [{ productId: 13, quantity: 1, reason: "damaged", orderLineId: String(jam.id), shopLine: { orderId: "res-7", lineId: "size-3" } }],
  });
  expect(sent[0].remarks).toBe(`Company loss: failed delivery, Order #${order.id}. Written off after inspection; refunded in CREOMS by Ana Reyes.`);
  expect("lotCode" in sent[0].lines[0]).toBe(false);
  expect(views.map(view => [view.productName, view.state, view.number])).toEqual([
    ["Ube Jam 250g", "sent", "SWO-2026-0001"], ["Halaya tub L", "sent", "SWO-2026-0002"],
  ]);
  expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0].status).toBe("cancelled");
});

test("goods that never came back open one write-off per line, filed as lost, with the Manager's reason", async () => {
  const { order } = await seed();
  const { ims, sent } = fakeIms();
  const result = await settle(order.id, "write-off", "lost-by-courier");
  expect(result.lossReason).toBe("lost-by-courier");
  await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");
  expect(sent.map(body => body.lines[0].reason)).toEqual(["lost", "lost"]);
  expect(sent[0].remarks).toContain(`Company loss: cancellation after dispatch, Order #${order.id}. Lost by the courier`);
  expect((await rows()).map(row => row.source)).toEqual(["cancellation-after-dispatch", "cancellation-after-dispatch"]);
});

test("perishable goods past saving are filed as spoiled", async () => {
  const { order } = await seed({ failed: "none" });
  const { ims, sent } = fakeIms();
  await settle(order.id, "write-off", "perishable");
  await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");
  expect(sent.map(body => body.lines[0].reason)).toEqual(["spoiled", "spoiled"]);
  expect((await rows())[0].source).toBe("failed-delivery");
});

test("a restock opens nothing", async () => {
  const { order } = await seed({ failed: "restock" });
  const { ims, sent } = fakeIms();
  await settle(order.id, "restock");
  expect(await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes")).toEqual([]);
  expect(sent).toEqual([]);
  expect(await rows()).toEqual([]);
});

test("never coming back is refused with a restock, or after the goods came back and were inspected", async () => {
  const { order } = await seed({ failed: "write-off" });
  await expect(settle(order.id, "restock", "lost-by-courier")).rejects.toThrow();
  await expect(settle(order.id, "write-off", "kept-by-rider")).rejects.toThrow("cannot be recorded as never coming back");
  expect(await rows()).toEqual([]);
});

test("when IMS is down the cancellation and refund stand, the lines show failed, and Retry sends them", async () => {
  const { order } = await seed({ failed: "write-off" });
  const { ims, sent, state } = fakeIms();
  state.down = true;
  await settle(order.id, "write-off");
  const failed = await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");
  expect(failed.map(view => [view.state, view.error])).toEqual([
    ["failed", "IMS could not be reached. Retry the write-off."], ["failed", "IMS could not be reached. Retry the write-off."],
  ]);
  expect((await db.select().from(orders).where(eq(orders.id, order.id)))[0].status).toBe("cancelled");

  state.down = false;
  state.refuse = "A lot this Order line was sold from no longer exists.";
  expect((await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes"))[0]).toMatchObject({ state: "failed", error: "A lot this Order line was sold from no longer exists." });

  state.refuse = null;
  const retried = await createLossWriteOffs(db as never, ims).send(order.id, "Ben Cruz");
  expect(retried.map(view => view.state)).toEqual(["sent", "sent"]);
  expect(sent).toHaveLength(2);
  expect(sent[0].requestedByName).toBe("Ben Cruz");
});

test("a replay of the settlement or of a send opens no second write-off", async () => {
  const { order } = await seed({ failed: "write-off" });
  const { ims, sent, numbers } = fakeIms();
  await settle(order.id, "write-off");
  await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");
  await settle(order.id, "write-off");
  await createLossWriteOffs(db as never, ims).send(order.id, "Ana Reyes");
  expect(await rows()).toHaveLength(2);
  expect(sent).toHaveLength(2);
  expect(numbers.size).toBe(2);
  await expect(settle(order.id, "write-off", "lost-by-courier")).rejects.toThrow("different details");
});

test("the Retry route needs the CREOMS credential and an Order with a write-off", async () => {
  const { POST } = await import("../app/api/internal/orders/[id]/ims-write-off/route");
  const call = (id: string, headers: Record<string, string> = {}) => POST(new Request("https://shop.test/x", { method: "POST", headers, body: JSON.stringify(staff) }),
    { params: Promise.resolve({ id }) } as never);
  const { order } = await seed();
  expect((await call(String(order.id))).status).toBe(401);
  const auth = { Authorization: `Bearer ${mintCreomsCredential({})}` };
  expect((await call("abc", auth)).status).toBe(400);
  expect((await call(String(order.id), auth)).status).toBe(404);
});
