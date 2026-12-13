import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { orderRefunds, orders, orderXenditInvoices } from "../lib/db/schema";
import { creomsRefundCredential, mintCreomsCredential } from "../lib/orders/creoms-credential";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

vi.mock("next/server", () => ({ after: () => undefined }));
const database = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDatabase: database.get }));
vi.mock("@/lib/orders/staff-signal", () => ({ scheduleOrdersChanged: vi.fn() }));

const secret = "s".repeat(40);
let client: PGlite;
let db: TestDb;
let orderId: number;
let xendit: (url: URL) => Response;

beforeEach(async () => {
  vi.stubEnv("CREOMS_SERVICE_SECRET", secret);
  vi.stubEnv("XENDIT_SECRET_KEY", "xnd_development_key");
  vi.stubEnv("XENDIT_WEBHOOK_TOKEN", "token");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shop.test");
  client = await createTestDatabase();
  ({ db, order: { id: orderId } } = await seedPaidOrder(client));
  database.get.mockReturnValue(db);
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
  xendit = () => Response.json({ id: "rfd_1", reference_id: "x", status: "PENDING", amount: 355 });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => xendit(new URL(input))));
});
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await client.close(); });

const auth = (scope: { audience: string; scope: string } = creomsRefundCredential) => ({ Authorization: `Bearer ${mintCreomsCredential({ secret, ...scope })}` });
const issue = async (body: Record<string, unknown>, headers: Record<string, string> = auth()) => {
  const { POST } = await import("../app/api/internal/refunds/route");
  return POST(new Request("https://shop.test/api/internal/refunds", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
};
const body = (patch = {}) => ({ orderId, source: "cancellation", sourceId: "cancel-1", amountInCentavos: 35500, approvedByName: "Ana Reyes", reason: "CANCELLATION", ...patch });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

test("refuses another scope", async () => {
  expect((await issue(body(), auth({ audience: "brenraphaels-xendit", scope: "xendit:read" }))).status).toBe(401);
});

test("issues a pending manual refund with the full account to send it to, and never calls Xendit", async () => {
  const ok = await issue(body());
  expect(ok.status).toBe(200);
  expect(ok.headers.get("Cache-Control")).toBe("no-store");
  expect((await ok.json()).refund).toMatchObject({ status: "pending", rail: "manual", xenditId: null, orderId, approvedByName: "Ana Reyes",
    destination: { method: "gcash", accountName: "Maria Santos", accountNumber: "09171234567", bankName: null, source: "contact-number" } });
  expect(fetch).not.toHaveBeenCalled();
});

test("bad input is 400 and an over-refund is 409", async () => {
  expect((await issue(body({ amountInCentavos: "lots" }))).status).toBe(400);
  expect((await issue(body({ source: "gift" }))).status).toBe(400);
  const over = await issue(body({ amountInCentavos: 99999 }));
  expect(over.status).toBe(409);
  expect(await over.json()).toEqual({ error: "The refund is more than what is left to refund on this Order." });
});

test("lists refunds in a period", async () => {
  await issue(body());
  const { GET } = await import("../app/api/internal/refunds/route");
  const listed = await GET(new Request("https://shop.test/api/internal/refunds?from=2000-01-01T00:00:00.000Z", { headers: auth() }));
  expect((await listed.json()).refunds).toHaveLength(1);
  const none = await GET(new Request("https://shop.test/api/internal/refunds?from=2999-01-01T00:00:00.000Z", { headers: auth() }));
  expect((await none.json()).refunds).toHaveLength(0);
  expect((await GET(new Request("https://shop.test/api/internal/refunds?from=soon", { headers: auth() }))).status).toBe(400);
});

test("retry needs a failed refund; manual marks a pending one Refunded with the amount, reference and screenshot", async () => {
  const pending = (await (await issue(body())).json()).refund;
  const retry = await import("../app/api/internal/refunds/[id]/retry/route");
  const refusedRetry = await retry.POST(new Request("https://shop.test/x", { method: "POST", headers: auth() }), ctx(pending.id));
  expect(refusedRetry.status).toBe(409);
  expect(await refusedRetry.json()).toEqual({ error: "Only a failed refund can be sent again." });

  const manual = await import("../app/api/internal/refunds/[id]/manual/route");
  const mark = (payload: Record<string, unknown>) => manual.POST(new Request("https://shop.test/x", { method: "POST", headers: { ...auth(), "Content-Type": "application/json" },
    body: JSON.stringify(payload) }), ctx(pending.id));
  expect((await mark({ amountInCentavos: 35500, reference: "GC-1", recordedByName: "Ben Cruz" })).status).toBe(400);
  expect((await mark({ amountInCentavos: 35500, proofFileId: "f1", recordedByName: "Ben Cruz" })).status).toBe(400);
  const done = await mark({ amountInCentavos: 35000, proofFileId: "f1", reference: "GC-1", recordedByName: "Ben Cruz" });
  expect(done.status).toBe(200);
  expect((await done.json()).refund).toMatchObject({ status: "manual-done", rail: "manual", amountInCentavos: 35000, manualReference: "GC-1", recordedByName: "Ben Cruz" });
});

test("check asks Xendit about an older pending Xendit refund; restart issues a cancelled Order's refund once", async () => {
  const [pending] = await db.insert(orderRefunds).values({ id: "ref_old", orderId, customerId: "c1", source: "cancellation", sourceId: "old-1", amountInCentavos: 35500,
    rail: "xendit-refund", status: "pending", xenditInvoiceId: "inv_1", xenditId: "rfd_1", approvedByName: "Ana Reyes" }).returning();
  xendit = () => Response.json({ id: "rfd_1", reference_id: pending.id, status: "SUCCEEDED", amount: 355 });
  const check = await import("../app/api/internal/refunds/[id]/check/route");
  const checked = await check.POST(new Request("https://shop.test/x", { method: "POST", headers: auth() }), ctx(pending.id));
  expect((await checked.json()).refund).toMatchObject({ status: "succeeded" });

  await db.delete(orderRefunds);
  await db.update(orders).set({ status: "cancelled", paidAt: new Date() });
  xendit = () => Response.json({ id: "rfd_2", reference_id: "x", status: "PENDING", amount: 355 });
  const restart = await import("../app/api/internal/orders/[id]/refund/route");
  const call = () => restart.POST(new Request("https://shop.test/x", { method: "POST", headers: { ...auth(), "Content-Type": "application/json" }, body: JSON.stringify({ approvedByName: "Mario Cruz" }) }),
    { params: Promise.resolve({ id: String(orderId) }) });
  const first = await (await call()).json();
  expect(first.refund).toMatchObject({ source: "cancellation", sourceId: `order-${orderId}`, amountInCentavos: 35500, approvedByName: "Mario Cruz" });
  expect((await (await call()).json()).refund.id).toBe(first.refund.id);
  await db.update(orders).set({ status: "paid" });
  expect((await call()).status).toBe(409);
});
