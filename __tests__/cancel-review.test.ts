import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { customers } from "../lib/db/schema";
import { createCancelReviews, listCustomerCancelReviews } from "../lib/orders/cancel-review";
import { listCustomerCancellationRefunds } from "../lib/orders/cancellation-refund-status";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
const REQUEST = "2ad2bd6e-2641-4762-8071-9620551c0484";
const OTHER = "7f1d9a4e-1111-4222-8333-944455556666";

beforeEach(async () => {
  client = await createTestDatabase();
  await drizzle(client).insert(customers).values({ id: "customer-1", firstName: "Jane", lastName: "Doe", fullName: "Jane Doe", email: "jane@example.com", contactNumber: "09171234567", marketingOptIn: false });
});
afterEach(async () => { await client.close(); });

async function order(status = "paid") {
  const row = await client.query<{ id: number }>(
    "insert into orders (customer_id, fulfillment_method, payment_method, status, subtotal_in_centavos, paid_at) values ('customer-1','delivery','qrph',$1,35500, now()) returning id", [status]);
  return row.rows[0].id;
}

// Owner's request, 2026-12-13: a Staff request to cancel a paid Order shows the Customer "Cancellation in review".
test("CREOMS opens the review with the reason; only the same request closes it", async () => {
  const db = drizzle(client), reviews = createCancelReviews(db), id = await order();
  expect(await reviews.open(id, REQUEST, "Payment problem: Paid twice")).toEqual({ id, open: true });
  expect((await listCustomerCancelReviews(db, "customer-1")).get(id)).toMatchObject({ reason: "Payment problem: Paid twice" });

  await reviews.close(id, OTHER);
  expect((await listCustomerCancelReviews(db, "customer-1")).has(id)).toBe(true);
  await reviews.close(id, REQUEST);
  expect((await listCustomerCancelReviews(db, "customer-1")).has(id)).toBe(false);
});

test("a dispatched or cancelled Order shows no review: the cancellation itself is shown instead", async () => {
  const db = drizzle(client), reviews = createCancelReviews(db);
  const dispatched = await order("dispatched");
  expect(await reviews.open(dispatched, REQUEST, "Courier problem")).toEqual({ id: dispatched, open: false });
  const paid = await order();
  await reviews.open(paid, OTHER, "Courier problem");
  await client.query("update orders set status = 'cancelled' where id = $1", [paid]);
  expect((await listCustomerCancelReviews(db, "customer-1")).size).toBe(0);
});

test("the Customer sees the latest cancellation refund of each Order, never a Return's", async () => {
  const db = drizzle(client), id = await order("cancelled");
  const insert = (rid: string, source: string, status: string, at: string) => client.query(
    `insert into order_refunds (id, order_id, customer_id, source, source_id, amount_in_centavos, rail, status, approved_by_name, created_at)
     values ($1, $2, 'customer-1', $3, $1, 35500, 'xendit-refund', $4, 'Mario', $5)`, [rid, id, source, status, at]);
  await insert("r1", "cancellation", "failed", "2026-12-13T01:00:00Z");
  await insert("r2", "cancellation", "succeeded", "2026-12-13T02:00:00Z");
  await insert("r3", "return", "pending", "2026-12-13T03:00:00Z");
  expect((await listCustomerCancellationRefunds(db, "customer-1")).get(id)).toMatchObject({ state: "refunded", amountInCentavos: 35500 });
});
