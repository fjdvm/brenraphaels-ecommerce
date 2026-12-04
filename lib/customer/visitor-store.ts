import { asc, desc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { addresses, customers } from "../db/schema";
import type { VisitorStore } from "./visitor";

export function createVisitorStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>): VisitorStore & { hasCustomer(userId: string): Promise<boolean> } {
  return {
    /** Whether this login has Customer details on file: one indexed lookup, no Addresses. */
    async hasCustomer(userId) {
      const [customer] = await db.select({ id: customers.id }).from(customers).where(eq(customers.id, userId)).limit(1);
      return customer !== undefined;
    },
    async findCustomer(userId) {
      const [customer] = await db
        .select({
          userId: customers.id,
          firstName: customers.firstName,
          middleName: customers.middleName,
          lastName: customers.lastName,
          fullName: customers.fullName,
          email: customers.email,
          contactNumber: customers.contactNumber,
        })
        .from(customers)
        .where(eq(customers.id, userId))
        .limit(1);
      if (!customer) {
        return undefined;
      }

      const customerAddresses = await db
        .select({
          id: addresses.id,
          label: addresses.label,
          street: addresses.street,
          barangay: addresses.barangay,
          city: addresses.city,
          province: addresses.province,
          region: addresses.region,
          postalCode: addresses.postalCode,
          country: addresses.country,
          isDefault: addresses.isDefault,
        })
        .from(addresses)
        .where(eq(addresses.customerId, userId))
        .orderBy(desc(addresses.isDefault), asc(addresses.id));

      return { ...customer, addresses: customerAddresses };
    },
  };
}
