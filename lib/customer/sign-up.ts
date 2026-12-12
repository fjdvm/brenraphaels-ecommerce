import { and, eq, isNotNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import type { AuditEvent } from "../audit/gateway";
import { addresses, customers, welcomeEmails } from "../db/schema";
import { ContactNumberTakenError } from "./contact-number";
import {
  composeFullName,
  customerSignUpSchema,
  type CustomerSignUp,
} from "./sign-up-schema";

export { customerSignUpSchema, type CustomerSignUp };

type CustomerDetails = {
  userId: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  fullName: string;
  email: string;
  contactNumber: string;
  marketingOptIn: boolean;
  address: {
    street: string;
    barangay: string;
    city: string;
    province: string;
    postalCode: string;
  };
};

export type SaveCustomerOutcome =
  | "saved"
  /** This login's own Customer details were already saved; nothing was changed. */
  | "already-saved"
  /** Another login's Customer already has this email; nothing was saved. */
  | "email-taken"
  /** Another Customer already has this contact number; nothing was saved. */
  | "contact-number-taken";

export type CustomerStore = {
  hasEmail(email: string): Promise<boolean>;
  /** The email of the Customer holding this contact number (deleted ones included), or null when it is free. */
  findContactNumberOwner?(contactNumber: string): Promise<string | null>;
  /** The id of the Deleted Customer with this email, if there is one. */
  findDeletedId?(email: string): Promise<string | null>;
  save(details: CustomerDetails): Promise<SaveCustomerOutcome>;
};

/** Claims the one welcome email a Customer gets; true only the first time. */
export type WelcomeEmailStore = {
  claim(customerId: string): Promise<boolean>;
  release(customerId: string): Promise<void>;
};

export function createWelcomeEmailStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>): WelcomeEmailStore {
  return {
    async claim(customerId) {
      const rows = await db
        .insert(welcomeEmails)
        .values({ customerId })
        .onConflictDoNothing()
        .returning({ id: welcomeEmails.customerId });
      return rows.length === 1;
    },
    async release(customerId) {
      await db.delete(welcomeEmails).where(eq(welcomeEmails.customerId, customerId));
    },
  };
}

export type NeonAuth = {
  createLogin(details: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<{ userId: string }>;
  sendVerificationEmail(email: string): Promise<void>;
};

export class CustomerDetailsSaveError extends Error {
  constructor(cause: unknown) {
    super("The login was created but Customer details could not be saved.", {
      cause,
    });
    this.name = "CustomerDetailsSaveError";
  }
}

export class SignUpAuthError extends Error {
  constructor(cause: unknown) {
    super("Neon Auth could not create the login or send the confirmation email.", {
      cause,
    });
    this.name = "SignUpAuthError";
  }
}

export function createCustomerStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>): CustomerStore {
  return {
    async hasEmail(email) {
      const [customer] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.email, email))
        .limit(1);
      return Boolean(customer);
    },
    async findContactNumberOwner(contactNumber) {
      const [customer] = await db
        .select({ email: customers.email })
        .from(customers)
        .where(eq(customers.contactNumber, contactNumber))
        .limit(1);
      return customer?.email ?? null;
    },
    async findDeletedId(email) {
      const [customer] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.email, email), isNotNull(customers.deletedAt)))
        .limit(1);
      return customer?.id ?? null;
    },
    async save(details) {
      return db.transaction(async (transaction) => {
        const [customer] = await transaction
          .insert(customers)
          .values({
          id: details.userId,
          firstName: details.firstName,
          middleName: details.middleName,
          lastName: details.lastName,
          fullName: details.fullName,
          email: details.email,
          contactNumber: details.contactNumber,
          marketingOptIn: details.marketingOptIn,
          })
          // No target, so a clash on the id (a double submit) or the contact number is handled too.
          .onConflictDoNothing()
          .returning({ id: customers.id });

        if (!customer) {
          const [own] = await transaction
            .select({ id: customers.id })
            .from(customers)
            .where(eq(customers.id, details.userId))
            .limit(1);
          if (own) return "already-saved";
          const [sameEmail] = await transaction
            .select({ id: customers.id })
            .from(customers)
            .where(eq(customers.email, details.email))
            .limit(1);
          return sameEmail ? "email-taken" : "contact-number-taken";
        }

        await transaction.insert(addresses).values({
          customerId: details.userId,
          label: "Home",
          street: details.address.street,
          barangay: details.address.barangay,
          city: details.address.city,
          province: details.address.province,
          postalCode: details.address.postalCode,
          country: "Philippines",
          isDefault: true,
        });

        return "saved";
      });
    },
  };
}

/** A short failure reason with every email address (and the recipient) removed. */
function failureReason(error: unknown, recipient: string) {
  const message = error instanceof Error ? error.message : String(error);
  const cleaned = message
    .replaceAll(recipient, "[email]")
    .replace(/[^\s<>"']+@[^\s<>"']+/g, "[email]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
  return cleaned || "Unknown error";
}

/**
 * Sends the one welcome email a new Customer gets, and records whether it went. Used by the email sign-up and by
 * Complete profile (a Customer who signed up with Google). A failure is logged and never fails the caller.
 */
export async function sendWelcomeEmailOnce(
  customer: { customerId: string; email: string; firstName: string },
  dependencies: {
    store: WelcomeEmailStore;
    send(email: string, firstName: string): Promise<void>;
    audit?: (event: AuditEvent) => Promise<void>;
  },
) {
  const { customerId, email, firstName } = customer;
  const { store, send } = dependencies;
  const actor = { type: "customer", id: customerId, display_name: "Customer" };
  // One event per outcome and Customer: the key makes a retry record it once.
  // The reason never carries an email address.
  const recordOutcome = async (result: "sent" | "failed", reason?: string) => {
    if (!dependencies.audit) return;
    try {
      await dependencies.audit({
        source: "Ecommerce",
        action: "customer.welcome_email_sent",
        outcome: result === "sent" ? "success" : "failure",
        actor,
        subject: actor,
        target: actor,
        description:
          result === "sent"
            ? "Welcome email sent"
            : `Welcome email failed: ${reason}`,
        occurred_at: new Date().toISOString(),
        idempotency_key: `welcome-email:${result}:${customerId}`,
      });
    } catch (error) {
      console.error("Welcome email audit event failed", error);
    }
  };
  // The claim is the idempotency key: a retry or double submit finds it taken.
  try {
    if (await store.claim(customerId)) {
      try {
        await send(email, firstName);
        await recordOutcome("sent");
      } catch (error) {
        // Free the claim so a retry can still send the one email.
        await store.release(customerId);
        await recordOutcome("failed", failureReason(error, email));
        throw error;
      }
    }
  } catch (error) {
    console.error("Welcome email failed", error);
  }
}

export async function signUpCustomer(
  input: CustomerSignUp,
  dependencies: {
    auth: NeonAuth;
    customerStore: CustomerStore;
    /** Writes the "customer.signed_up" Audit Event. Optional; a failure never fails sign-up. */
    audit?: (event: AuditEvent) => Promise<void>;
    /** Sends the welcome email once per Customer. A failure never fails sign-up. */
    welcome?: {
      store: WelcomeEmailStore;
      send(email: string, firstName: string): Promise<void>;
    };
    /**
     * Removes a Deleted Customer's old login so signing up again creates a fresh
     * one with the new password. The profile is restored only after the email is
     * verified (see `restoreReturningCustomer`).
     */
    removeLogin?: (userId: string) => Promise<void>;
  },
) {
  const signUp = customerSignUpSchema.parse(input);
  const email = signUp.email.toLowerCase();
  const fullName = composeFullName(signUp);
  const existingCustomer = await dependencies.customerStore.hasEmail(email);
  // A number held by another Customer is refused before the login is made, so no login is left without details.
  const numberOwner = await dependencies.customerStore.findContactNumberOwner?.(signUp.contactNumber);
  if (numberOwner && numberOwner !== email) throw new ContactNumberTakenError();
  const deletedId = dependencies.removeLogin
    ? await dependencies.customerStore.findDeletedId?.(email)
    : null;
  if (deletedId && dependencies.removeLogin) {
    try {
      await dependencies.removeLogin(deletedId);
    } catch (error) {
      throw new SignUpAuthError(error);
    }
  }
  let login: { userId: string };
  try {
    login = await dependencies.auth.createLogin({
      email,
      password: signUp.password,
      fullName,
    });
  } catch (error) {
    throw new SignUpAuthError(error);
  }

  if (existingCustomer) {
    // Neon Auth sends only when this is an unverified email, while returning a
    // neutral response for an existing verified login.
    try {
      await dependencies.auth.sendVerificationEmail(email);
    } catch (error) {
      throw new SignUpAuthError(error);
    }
    return { email };
  }

  let outcome: SaveCustomerOutcome;
  try {
    outcome = await dependencies.customerStore.save({
      userId: login.userId,
      firstName: signUp.firstName,
      middleName: signUp.middleName || null,
      lastName: signUp.lastName,
      fullName,
      email,
      contactNumber: signUp.contactNumber,
      // Sign-up no longer asks about marketing emails, so nobody is opted in.
      marketingOptIn: false,
      address: {
        street: signUp.street,
        barangay: signUp.barangay,
        city: signUp.city,
        province: signUp.province,
        postalCode: signUp.postalCode,
      },
    });
  } catch (error) {
    throw new CustomerDetailsSaveError(error);
  }
  // Another sign-up took the number between the check and the save: the login exists, so the Customer
  // finishes on Complete profile with another number.
  if (outcome === "contact-number-taken") {
    throw new CustomerDetailsSaveError(new ContactNumberTakenError());
  }

  if (outcome !== "email-taken" && dependencies.audit) {
    // The key makes a retried or double-submitted sign-up record it once. No
    // email address or field value goes in the event.
    const customer = { type: "customer", id: login.userId, display_name: "Customer" };
    try {
      await dependencies.audit({
        source: "Ecommerce",
        action: "customer.signed_up",
        outcome: "success",
        actor: customer,
        subject: customer,
        target: customer,
        description: "Customer registered",
        occurred_at: new Date().toISOString(),
        idempotency_key: `registration:${login.userId}`,
      });
    } catch (error) {
      console.error("Registration audit event failed", error);
    }
  }

  if (outcome !== "email-taken" && dependencies.welcome) {
    await sendWelcomeEmailOnce({ customerId: login.userId, email, firstName: signUp.firstName }, { ...dependencies.welcome, audit: dependencies.audit });
  }

  // The new Customer's id; absent when nothing was created.
  return { email, customerId: outcome === "saved" ? login.userId : undefined };
}
