import { readFile } from "node:fs/promises";

import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { orderRefunds, orderReturns } from "../lib/db/schema";
import { seedPaidOrder, type TestDb } from "./helpers/refund-fixtures";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
let db: TestDb;
beforeEach(async () => { client = await createTestDatabase(); ({ db } = await seedPaidOrder(client)); });
afterEach(async () => { await client.close(); });

test("the migration copies refunded Returns in as manual refunds, once", async () => {
  const { order } = await seedPaidOrder(client, { status: "delivered" });
  await db.insert(orderReturns).values({ orderId: order.id, reason: "damaged", amountInCentavos: 25000, status: "refunded", refundAmountInCentavos: 25000,
    refundPaidMethod: "gcash", refundPaidOn: "2026-11-02", refundReference: "GC-1", refundProofFileId: "p1", refundedAt: new Date("2026-11-02T00:00:00Z") });
  // The backfill ran before 0078 dropped approved_discount_in_centavos; give it back the schema it ran against.
  await client.exec(`ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "approved_discount_in_centavos" integer`);
  const backfill = (await readFile("drizzle/0073_order_refunds.sql", "utf8")).split("--> statement-breakpoint").filter((s) => s.includes("INSERT INTO"));
  for (let run = 0; run < 2; run++) for (const statement of backfill) await client.exec(statement);
  expect(await db.select().from(orderRefunds)).toEqual([expect.objectContaining({ source: "return", rail: "manual", status: "manual-done", amountInCentavos: 25000, destinationMethod: "gcash", manualReference: "GC-1", proofFileId: "p1" })]);
});
