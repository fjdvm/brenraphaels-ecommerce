import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { customers, orders } from "../../lib/db/schema";

export type TestDb = ReturnType<typeof drizzle>;

/** One Customer (c1, Maria) and a paid ₱355 Order for her. */
export async function seedPaidOrder(client: PGlite, patch: Partial<typeof orders.$inferInsert> = {}) {
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "m@example.com", contactNumber: "09171234567", marketingOptIn: false }).onConflictDoNothing();
  const [order] = await db.insert(orders).values({ customerId: "c1", status: "paid", fulfillmentMethod: "pickup", paymentMethod: "gcash", subtotalInCentavos: 35500, ...patch }).returning();
  return { db, order };
}
