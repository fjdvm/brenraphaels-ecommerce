import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { orderXenditInvoices } from "../lib/db/schema";
import type { XenditClient } from "../lib/payments/xendit";
import { refundCancelledOrder } from "../lib/refunds/cancellation-refund";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
const xendit = { createRefund: vi.fn(async (i: { refundId: string; amountInCentavos: number }) => ({ id: "rfd_1", referenceId: i.refundId, status: "PENDING", amountInCentavos: i.amountInCentavos, failureCode: null })) } as unknown as XenditClient;
const deps = () => ({ db, xendit, mail: async () => undefined });

beforeEach(async () => { client = await createTestDatabase(); vi.clearAllMocks(); });
afterEach(async () => { await client.close(); });

test("a paid Order that is cancelled is refunded in full, once, under the approver's name", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: new Date(), totalInCentavos: 35500 }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
  const refund = await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" });
  expect(refund).toMatchObject({ source: "cancellation", sourceId: `order-${order.id}`, amountInCentavos: 35500, status: "pending", approvedByName: "Ana Reyes" });
  expect((await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" }))?.id).toBe(refund?.id);
  expect(xendit.createRefund).toHaveBeenCalledTimes(1);
});

test("an unpaid Order needs no refund", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "cancelled", paidAt: null }));
  expect(await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes" })).toBeNull();
});

test("cancelled items on a paid Order refund only those items", async () => {
  let order;
  ({ db, order } = await seedPaidOrder(client, { status: "paid", paidAt: new Date(), totalInCentavos: 35500 }));
  await db.insert(orderXenditInvoices).values({ id: "inv_1", orderId: order.id, amountInCentavos: 35500, status: "PAID", invoiceUrl: "https://x", expiresAt: new Date(), paidAt: new Date(), paidAmountInCentavos: 35500, paymentChannel: "GCASH" });
  const refund = await refundCancelledOrder(deps(), { orderId: order.id, approvedByName: "Ana Reyes", items: { lineIds: [3, 1], amountInCentavos: 12000 } });
  expect(refund).toMatchObject({ sourceId: `order-${order.id}-items-1-3`, amountInCentavos: 12000 });
});
