import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { orderRefunds } from "../lib/db/schema";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
let orderId: number;
beforeEach(async () => {
  client = await createTestDatabase();
  ({ db, order: { id: orderId } } = await seedPaidOrder(client));
});
afterEach(async () => { await client.close(); });

const row = (patch: Partial<typeof orderRefunds.$inferInsert> = {}) => ({
  id: `ref_${Math.random().toString(36).slice(2)}`, orderId, customerId: "c1", source: "cancellation" as const, sourceId: "c1",
  amountInCentavos: 35500, rail: "xendit-refund" as const, status: "pending" as const, approvedByName: "Ana Reyes", ...patch,
});

test("inserts a refund and refuses a second one for the same source", async () => {
  await db.insert(orderRefunds).values(row());
  await expect(db.insert(orderRefunds).values(row())).rejects.toThrow();
  expect(await db.select().from(orderRefunds)).toHaveLength(1);
});

test("refuses a zero amount and an unknown status", async () => {
  await expect(db.insert(orderRefunds).values(row({ amountInCentavos: 0 }))).rejects.toThrow();
  await expect(db.insert(orderRefunds).values(row({ status: "done" as never }))).rejects.toThrow();
});
