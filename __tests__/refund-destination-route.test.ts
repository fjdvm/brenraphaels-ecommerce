import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { customers, orderRefunds } from "../lib/db/schema";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

vi.mock("next/server", () => ({ after: () => undefined }));
const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));
const visitor = vi.hoisted(() => ({ current: vi.fn() }));
vi.mock("@/lib/customer/current-visitor", () => ({ currentVisitor: visitor.current }));

let client: PGlite;
let db: TestDb;
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
  vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.test");
  client = await createTestDatabase();
  let orderId: number;
  ({ db, order: { id: orderId } } = await seedPaidOrder(client));
  await db.insert(customers).values({ id: "c2", firstName: "Jo", lastName: "Cruz", fullName: "Jo Cruz", email: "j@example.com", contactNumber: "09170000000", marketingOptIn: false });
  database.get.mockReturnValue(db);
  await db.insert(orderRefunds).values({ id: "ref_1", orderId, customerId: "c1", source: "cancellation", sourceId: "c-1", amountInCentavos: 35500,
    rail: "xendit-payout", status: "waiting-destination", approvedByName: "Ana Reyes" });
  fetcher = vi.fn(async () => Response.json({ id: "disb-1", reference_id: "ref_1", status: "ACCEPTED", amount: 355 }));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await client.close(); });

const as = (userId: string) => visitor.current.mockResolvedValue({ state: "customer", customer: { userId, name: "x" } });
const give = async (body: unknown = { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", confirmed: true }) => {
  const { POST } = await import("../app/api/refunds/[id]/destination/route");
  return POST(new Request("https://shop.test/api/refunds/ref_1/destination", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: "ref_1" }) });
};

test("another Customer's refund is not found", async () => {
  as("c2");
  expect((await give()).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
});

test("the owner gives a GCash account: one payout is sent, and a second submit is refused", async () => {
  as("c1");
  const response = await give();
  expect(response.status).toBe(200);
  expect((await response.json()).refund).toMatchObject({ status: "pending", destinationMethod: "gcash" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const again = await give();
  expect(again.status).toBe(409);
  expect(await again.json()).toEqual({ error: "This refund no longer needs your account details." });
});

test("asks to sign in, and checks the details", async () => {
  visitor.current.mockResolvedValue({ state: "guest" });
  expect((await give()).status).toBe(401);
  as("c1");
  expect((await give({ method: "gcash", accountName: "Maria", accountNumber: "1", confirmed: false })).status).toBe(400);
});
