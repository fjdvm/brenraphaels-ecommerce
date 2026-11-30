import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { createRefundStore } from "../lib/refunds/store";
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

const row = (id = "ref_1") => ({ id, orderId, customerId: "c1", source: "cancellation" as const, sourceId: "c-1", amountInCentavos: 35500,
  rail: "xendit-refund" as const, status: "pending" as const, approvedByName: "Ana Reyes" });

test("a second insert for the same source returns the first refund", async () => {
  const store = createRefundStore(db);
  const first = await store.insert(row("ref_1"));
  const second = await store.insert(row("ref_2"));
  expect(first.created).toBe(true);
  expect(second).toMatchObject({ created: false, refund: { id: "ref_1" } });
});

test("applies a webhook once and never moves a succeeded refund backwards", async () => {
  const store = createRefundStore(db);
  await store.insert(row());
  const once = await store.apply("ref_1", "xendit-succeeded", { xenditId: "rfd_1" });
  expect(once.changed).toBe(true);
  expect(once.refund.settledAt).toBeInstanceOf(Date);
  const twice = await store.apply("ref_1", "xendit-succeeded");
  expect(twice.changed).toBe(false);
  expect(twice.refund.settledAt?.getTime()).toBe(once.refund.settledAt?.getTime());
  const late = await store.apply("ref_1", "xendit-failed", { failureReason: "late" });
  expect(late).toMatchObject({ changed: false, refund: { status: "succeeded", failureReason: null } });
  expect(await store.byXenditId("rfd_1")).toMatchObject({ id: "ref_1" });
});

test("lists refunds newest first within a period, and finds a customer's waiting refunds", async () => {
  const store = createRefundStore(db);
  await store.insert({ ...row("ref_1"), createdAt: new Date("2026-11-01T00:00:00Z") });
  await store.insert({ ...row("ref_2"), sourceId: "c-2", status: "waiting-destination", rail: "xendit-payout", createdAt: new Date("2026-11-20T00:00:00Z") });
  expect((await store.list({})).map((r) => r.id)).toEqual(["ref_2", "ref_1"]);
  expect((await store.list({ from: new Date("2026-11-10T00:00:00Z") })).map((r) => r.id)).toEqual(["ref_2"]);
  expect((await store.waitingForCustomer("c1")).map((r) => r.id)).toEqual(["ref_2"]);
});
