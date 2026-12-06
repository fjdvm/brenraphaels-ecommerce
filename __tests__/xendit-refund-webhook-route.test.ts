import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { orderRefunds, stockOutbox } from "../lib/db/schema";
import { eq } from "drizzle-orm";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

const afterTasks = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { afterTasks.push(task); } }));
const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));

let client: PGlite;
let db: TestDb;
let orderId: number;
let readBack: { status: number; body: Record<string, unknown> };
let fetcher: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  afterTasks.length = 0;
  vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
  vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.test");
  client = await createTestDatabase();
  ({ db, order: { id: orderId } } = await seedPaidOrder(client));
  database.get.mockReturnValue(db);
  await db.insert(orderRefunds).values({ id: "ref_1", orderId, customerId: "c1", source: "cancellation", sourceId: "c-1", amountInCentavos: 35500,
    rail: "xendit-refund", status: "pending", xenditId: "rfd_123456", approvedByName: "Ana Reyes" });
  readBack = { status: 200, body: { id: "rfd_123456", reference_id: "ref_1", status: "SUCCEEDED", amount: 355 } };
  fetcher = vi.fn(async () => Response.json(readBack.body, { status: readBack.status }));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await client.close(); });

const post = async (body: unknown, token = "token") => {
  const { POST } = await import("../app/api/webhooks/xendit/refunds/route");
  return POST(new Request("https://shop.test/api/webhooks/xendit/refunds", { method: "POST", headers: { "x-callback-token": token }, body: JSON.stringify(body) }));
};
const status = async () => (await db.select().from(orderRefunds))[0].status;

test("refuses a bad token", async () => {
  expect((await post({ event: "refund.succeeded", data: { id: "rfd_123456" } }, "wrong")).status).toBe(401);
});

test("ignores Xendit's sample event and events it does not handle", async () => {
  expect(await (await post({ event: "refund.succeeded", data: { id: "rfd_sample_000" } })).json()).toMatchObject({ ok: true, ignored: "unknown refund" });
  expect(await (await post({ event: "invoice.paid", data: { id: "inv_123456" } })).json()).toMatchObject({ ok: true, ignored: "event" });
  expect(fetcher).not.toHaveBeenCalled();
});

test("settles a known refund from what Xendit reads back", async () => {
  const response = await post({ event: "refund.succeeded", data: { refund_id: "rfd_123456" } });
  expect(response.status).toBe(200);
  expect(await status()).toBe("succeeded");
  expect(new URL(fetcher.mock.calls[0][0] as string).pathname).toBe("/refunds/rfd_123456");
});

test("trusts the read-back, not the body", async () => {
  readBack.body = { id: "rfd_123456", status: "FAILED", amount: 355, failure_code: "REFUND_FAILED" };
  await post({ event: "refund.succeeded", data: { id: "rfd_123456", status: "SUCCEEDED" } });
  expect(await status()).toBe("failed");
});

test("answers 503 when Xendit cannot be read back, so it retries", async () => {
  readBack = { status: 500, body: { message: "down" } };
  expect((await post({ event: "refund.succeeded", data: { id: "rfd_123456" } })).status).toBe(503);
  expect(await status()).toBe("pending");
});

test("handles a payout event by its payout id", async () => {
  await db.update(orderRefunds).set({ rail: "xendit-payout", xenditId: "disb-123456" });
  readBack.body = { id: "disb-123456", status: "SUCCEEDED", amount: 355 };
  await post({ event: "v3_payout.succeeded", data: { payout_id: "disb-123456" } });
  expect(await status()).toBe("succeeded");
  expect(new URL(fetcher.mock.calls[0][0] as string).pathname).toBe("/v2/payouts/disb-123456");
});

test("finds a refund by our reference when Xendit's id was never saved", async () => {
  await db.update(orderRefunds).set({ xenditId: null });
  readBack.body = { id: "rfd_new_123", reference_id: "ref_1", status: "SUCCEEDED", amount: 355 };
  await post({ event: "refund.succeeded", data: { id: "rfd_new_123", reference_id: "ref_1" } });
  expect((await db.select().from(orderRefunds))[0]).toMatchObject({ status: "succeeded", xenditId: "rfd_new_123" });
});

test("the refund audit names a kept delivery fee and its reason", async () => {
  await db.update(orderRefunds).set({ deliveryFeeKeptInCentavos: 12000, deliveryFeeKeptReason: "Customer not home" }).where(eq(orderRefunds.id, "ref_1"));
  await post({ event: "refund.succeeded", data: { id: "rfd_123456" } });
  const [row] = (await db.select().from(stockOutbox)).filter((r) => (r.payload as { action?: string }).action === "refund.succeeded");
  expect((row.payload as { metadata: Record<string, unknown> }).metadata).toMatchObject({ deliveryFeeKeptInCentavos: 12000, deliveryFeeKeptReason: "Customer not home" });
});
