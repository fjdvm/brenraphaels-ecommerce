import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { customers } from "../db/schema";
import type { AuditEvent } from "../audit/gateway";
import { recordProfileUpdated } from "./profile-audit";
import { phoneField } from "../validators/fields";

const philippineMobileNumber = /^(\+63|0)9\d{9}$/;

/**
 * The Contact number format accepted when a Customer signs up or updates it. Either way of writing
 * it (+639… or 09…) is saved as 09XXXXXXXXX, so every Customer's number reads alike and compares equal.
 */
export const customerContactNumberSchema = z.object({
  contactNumber: phoneField("Contact number", {
    pattern: philippineMobileNumber,
    patternMessage: "Enter a valid PH mobile number, e.g. 09171234567",
  }).transform((value) => value.replace(/^\+63/, "0")),
});

export type CustomerContactNumber = z.input<typeof customerContactNumberSchema>;

/** Shown when the number already belongs to another Customer; it never says whose. */
export const contactNumberTakenMessage = "This contact number is already used by another account.";

/** The number belongs to another Customer; nothing was saved. */
export class ContactNumberTakenError extends Error {
  constructor() {
    super(contactNumberTakenMessage);
    this.name = "ContactNumberTakenError";
  }
}

/** True when a write failed on the one-number-per-Customer constraint (Drizzle wraps the Postgres error in `cause`). */
export function isContactNumberClash(error: unknown): boolean {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (code === "23505" && constraint === "customers_contact_number_unique") return true;
  }
  return false;
}

export type ContactNumberStore = {
  /** Saves the number and returns the names of the fields that changed. */
  update(userId: string, contactNumber: string): Promise<string[]>;
};

export function createContactNumberStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>): ContactNumberStore {
  return {
    async update(userId, contactNumber) {
      const [before] = await db
        .select({ contactNumber: customers.contactNumber })
        .from(customers)
        .where(eq(customers.id, userId));
      try {
        await db
          .update(customers)
          .set({ contactNumber })
          .where(eq(customers.id, userId));
      } catch (error) {
        if (isContactNumberClash(error)) throw new ContactNumberTakenError();
        throw error;
      }
      return before?.contactNumber === contactNumber ? [] : ["contactNumber"];
    },
  };
}

/**
 * Changes the Contact number belonging to the authenticated Customer only. Throws
 * `ContactNumberTakenError` when another Customer already has the number.
 */
export async function updateCustomerContactNumber(
  input: CustomerContactNumber,
  dependencies: {
    userId: string;
    contactNumberStore: ContactNumberStore;
    audit?: (event: AuditEvent) => Promise<void>;
  },
) {
  const { contactNumber } = customerContactNumberSchema.parse(input);
  const changed = await dependencies.contactNumberStore.update(dependencies.userId, contactNumber);
  await recordProfileUpdated(changed, dependencies);
}
