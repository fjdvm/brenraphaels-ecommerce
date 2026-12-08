import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { customerNotifications, customers, orders, orderReturns, orderReturnHistory } from "../lib/db/schema";
import { creomsReturnCredential, mintCreomsCredential } from "../lib/orders/creoms-credential";
import { LOT_CHECK_ACTOR } from "../lib/returns/lot-auto-reject";
import { createReturnStore } from "../lib/returns/returns";
import { returnNoticeContent } from "../lib/returns/return-notices";
import { POST } from "../app/api/internal/returns/[id]/reopen/route";
import { createTestDatabase } from "./helpers/test-database";

const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/orders/live-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/orders/live-events")>()),
  publishCustomerOrderEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/returns/return-notices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/returns/return-notices")>()),
  notifyReturnChange: vi.fn(async () => undefined),
}));

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let orderId: number;
const at = new Date("2026-12-08T12:00:00Z");
const manager = { type: "staff" as const, id: "bea", name: "Bea Cruz" };

beforeEach(async () => {
  vi.stubEnv("CREOMS_SERVICE_SECRET", "k".repeat(40));
  client = await createTestDatabase();
  db = drizzle(client);
  database.get.mockReturnValue(db);
  await db.insert(customers).values({ id: "customer-1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos",
    email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [order] = await db.insert(orders).values({ customerId: "customer-1", status: "delivered", fulfillmentMethod: "pickup",
    paymentMethod: "gcash", subtotalInCentavos: 100000 }).returning();
  orderId = order.id;
});
afterEach(async () => { await client.close(); vi.unstubAllEnvs(); });

async function rejected(by: typeof LOT_CHECK_ACTOR | typeof manager) {
  const [row] = await db.insert(orderReturns).values({ orderId, reason: "damaged", amountInCentavos: 21900 }).returning();
  await createReturnStore(db, { now: () => new Date("2026-12-08T11:58:00Z") }).transition(row.id, by, { status: "declined", declineReason: "Lot code fsdafsd is not in our records." });
  return row.id;
}

test("a Manager reopens a Lot-check rejection: Pending Review, reason cleared, note in history, Customer told", async () => {
  const id = await rejected(LOT_CHECK_ACTOR);
  const reopened = await createReturnStore(db, { now: () => at }).transition(id, manager, { status: "requested", reopenNote: "  The label reads 24A-118; IMS has it.  " });
  expect(reopened).toMatchObject({ status: "requested", declineReason: null, reopened: true, actedBy: { ...manager, at } });
  const history = await db.select().from(orderReturnHistory).orderBy(orderReturnHistory.id);
  expect(history.at(-1)).toMatchObject({ status: "requested", actorType: "staff", actorId: "bea", note: "The label reads 24A-118; IMS has it." });
  const notices = await db.select().from(customerNotifications);
  expect(notices.find((n) => n.type === "return.reopened")).toMatchObject({
    idempotencyKey: `return.reopened:${id}:${history.at(-1)!.id}`, title: `Refund request RMA-${id} is being reviewed again` });
  // Reviewed again, it can then be decided as usual.
  await expect(createReturnStore(db, { now: () => at }).transition(id, manager, { status: "approved" })).resolves.toMatchObject({ status: "approved" });
});

test("a person's rejection stays final, and only a declined Return reopens", async () => {
  const store = createReturnStore(db, { now: () => at });
  const byManager = await rejected(manager);
  await expect(store.transition(byManager, manager, { status: "requested", reopenNote: "Please look again." })).rejects.toThrow("Only a Return the Lot check rejected");
  const [waiting] = await db.insert(orderReturns).values({ orderId, reason: "damaged", amountInCentavos: 21900 }).returning();
  await expect(store.transition(waiting.id, manager, { status: "requested", reopenNote: "Again." })).rejects.toThrow("not allowed");
  const byLotCheck = await rejected(LOT_CHECK_ACTOR);
  await expect(store.transition(byLotCheck, { type: "customer", id: "customer-1", name: "Maria Santos" }, { status: "requested", reopenNote: "Me" })).rejects.toThrow("not allowed");
  await expect(store.transition(byLotCheck, manager, { status: "requested", reopenNote: "   " })).rejects.toThrow();
});

test("the reopened notice has its own wording", () => {
  const row = { id: 7, orderId: 3, status: "requested" } as Parameters<typeof returnNoticeContent>[0];
  expect(returnNoticeContent({ ...row, reopened: true }, "https://shop.test")!.body).toContain("checking your refund request RMA-7 again");
  expect(returnNoticeContent(row, "https://shop.test")!.title).toBe("Refund request RMA-7 received");
});

function call(id: number | string, body: unknown, token: string | null = mintCreomsCredential(creomsReturnCredential)) {
  return POST(new Request(`https://storefront.test/api/internal/returns/${id}/reopen`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: String(id) }) } as never);
}

test("the reopen route needs CREOMS' credential, a note and a Lot-check rejection", async () => {
  const id = await rejected(LOT_CHECK_ACTOR);
  expect((await call(id, { staffId: "bea", staffName: "Bea Cruz", reopenNote: "Look again" }, null)).status).toBe(401);
  expect((await call(id, { staffId: "bea", staffName: "Bea Cruz" })).status).toBe(400);
  expect((await call(id, { staffId: "bea", staffName: "Bea Cruz", reopenNote: "Look again", status: "approved" })).status).toBe(400);
  const ok = await call(id, { staffId: "bea", staffName: "Bea Cruz", reopenNote: "Look again" });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ id, status: "requested", actedBy: { id: "bea", name: "Bea Cruz" } });
  expect((await call(id, { staffId: "bea", staffName: "Bea Cruz", reopenNote: "Again" })).status).toBe(409);
  expect((await call(await rejected(manager), { staffId: "bea", staffName: "Bea Cruz", reopenNote: "Again" })).status).toBe(409);
});
