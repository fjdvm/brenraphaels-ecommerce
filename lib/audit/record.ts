import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { after } from "next/server";

import { getDatabase } from "../db";
import { customers, stockOutbox } from "../db/schema";
import { writeAuditEvent, type AuditEvent, type AuditIdentity } from "./gateway";

/**
 * The storefront's one audit path (fjdvm/epic-crms#841). Every event is saved in `stock_outbox` (kind "audit"), inside
 * the change's own transaction when the caller passes it, then sent to the audit-logs service right after the response;
 * anything not accepted is sent again by the stock-reservations cron (`sendPending`), under the same idempotency key, so
 * an outage never loses an event and a retry never records it twice. Recording never fails or slows the change itself.
 *
 * Staff actions taken in CREOMS through `app/api/internal/**` are recorded by CREOMS, not here (one event per fact).
 */
type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
export type AuditInput = Omit<AuditEvent, "source" | "occurred_at" | "idempotency_key"> & { occurred_at?: string; idempotency_key?: string };

/** A Customer as the log names them: their account id and their name. */
export function customerActor(customer: { id: string; fullName?: string | null; name?: string | null }): AuditIdentity {
  return { type: "customer", id: customer.id, display_name: customer.fullName || customer.name || "Customer" };
}

/** Looks up the Customer's name for an event; "Customer" when there is no profile yet. */
export async function customerIdentity(id: string, db: Db = getDatabase() as unknown as Db): Promise<AuditIdentity> {
  const [row] = await db.select({ fullName: customers.fullName }).from(customers).where(eq(customers.id, id)).catch(() => []);
  return customerActor({ id, fullName: row?.fullName });
}

/** Work no person started: a webhook from a provider, or one of the storefront's scheduled jobs. */
export const processActor = (id: string, display_name: string): AuditIdentity => ({ type: "system", id, display_name });
export const XENDIT = processActor("xendit", "Xendit");
export const LALAMOVE = processActor("lalamove", "Lalamove");
export const ANONYMOUS: AuditIdentity = { type: "anonymous", id: "unauthenticated", display_name: "Unauthenticated visitor" };

export const orderTarget = (id: number): AuditIdentity => ({ type: "order", id: String(id), display_name: `Order #${id}` });

function complete(input: AuditInput): AuditEvent {
  return {
    ...input, source: "Ecommerce", occurred_at: input.occurred_at ?? new Date().toISOString(),
    idempotency_key: input.idempotency_key ?? `${input.action}:${input.target.id}:${randomUUID()}`,
  };
}

/** Saves the event in the outbox. Pass the change's transaction to commit both together. */
export async function queueAudit(db: Db, input: AuditInput): Promise<AuditEvent> {
  const event = complete(input);
  await db.insert(stockOutbox).values({ key: event.idempotency_key!, kind: "audit", payload: event }).onConflictDoNothing();
  return event;
}

/** Sends one saved event now; the cron retries it if this fails. */
export async function deliverQueuedAudit(db: Db, event: AuditEvent, send: (event: AuditEvent) => Promise<void> = writeAuditEvent): Promise<void> {
  try {
    await send(event);
    await db.update(stockOutbox).set({ acceptedAt: new Date(), lastAttemptAt: new Date() }).where(eq(stockOutbox.key, event.idempotency_key!));
  } catch (error) {
    console.error("Audit event will be retried", error);
    await db.update(stockOutbox).set({ lastAttemptAt: new Date() }).where(eq(stockOutbox.key, event.idempotency_key!)).catch(() => {});
  }
}

/** Runs `work` after the response when there is one, so a slow gateway never holds up a Customer; otherwise now. */
function afterResponse(work: () => Promise<void>): Promise<void> {
  try {
    after(work);
    return Promise.resolve();
  } catch {
    return work();
  }
}

/**
 * Records an Audit Event: saved, then sent after the response. Never throws. Use `queueAudit(tx, ...)` instead when the
 * change runs in a transaction, and `deliverAfter(db, event)` once it commits.
 */
export async function recordAudit(input: AuditInput, db: Db = getDatabase() as unknown as Db): Promise<void> {
  try {
    const event = await queueAudit(db, input);
    await deliverAfter(db, event);
  } catch (error) {
    console.error("Audit event could not be saved", error);
  }
}

/** Sends a queued event after the response (best effort; the cron is the backstop). */
export function deliverAfter(db: Db, event: AuditEvent): Promise<void> {
  return afterResponse(() => deliverQueuedAudit(db, event));
}

/** The shape every injected `audit` dependency takes. */
export type RecordAudit = (event: AuditEvent) => Promise<void>;

/** For code written against the injected `audit(event)` dependency: the same durable path. */
export const durableAudit: RecordAudit = (event) => recordAudit(event);

/** One Customer's own action on their own account: actor, subject and target are the Customer. */
export async function recordCustomerAudit(
  customer: { userId: string; fullName?: string | null },
  action: string,
  description: string,
  extra: Partial<Pick<AuditInput, "outcome" | "target" | "metadata" | "customer_description" | "idempotency_key">> = {},
): Promise<void> {
  const who = customer.fullName ? customerActor({ id: customer.userId, fullName: customer.fullName }) : await customerIdentity(customer.userId);
  await recordAudit({ action, outcome: "success", actor: who, subject: who, target: who, description, ...extra });
}

/** The Customer an email belongs to, for an event about their account; never the email itself. */
export async function customerByEmail(email: string, db: Db = getDatabase() as unknown as Db): Promise<AuditIdentity | null> {
  const [row] = await db.select({ id: customers.id, fullName: customers.fullName }).from(customers)
    .where(eq(customers.email, email.trim().toLowerCase())).catch(() => []);
  return row ? customerActor(row) : null;
}

/** An account event where only an email was typed: the Customer when known, otherwise an unknown account. */
export async function recordAccountAudit(email: string, action: string, outcome: "success" | "failure", description: (who: string) => string, metadata?: Record<string, unknown>): Promise<void> {
  const known = await customerByEmail(email).catch(() => null);
  const target = known ?? { type: "customer", id: "unknown", display_name: "No matching account" };
  await recordAudit({
    action, outcome, actor: known && outcome === "success" ? known : ANONYMOUS, ...(known ? { subject: known } : {}), target,
    description: description(known?.display_name ?? "A visitor"), ...(metadata ? { metadata } : {}),
  });
}

/**
 * A scheduled job's run, recorded only when it changed something, so the log holds what happened rather than every
 * empty tick. Counts only.
 */
export async function recordJobRun(job: { id: string; name: string }, action: string, count: number, description: string, metadata: Record<string, unknown> = {}): Promise<void> {
  if (!(count > 0)) return;
  const at = new Date().toISOString();
  await recordAudit({
    action, outcome: "success", actor: processActor(job.id, job.name),
    target: { type: "job", id: job.id, display_name: job.name }, description, metadata: { count, ...metadata },
    occurred_at: at, idempotency_key: `${job.id}:${action}:${at}`,
  });
}
