import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { processActor, type AuditInput } from "../audit/record";
import { orderReturnItems } from "../db/schema";
import { createReturnLots, imsLots, type ImsLots, type LotCheck } from "./return-lots";
import { createReturnStore, LOT_CHECK_ACTOR_ID, ReturnTransitionError, type ReturnActor } from "./returns";

/**
 * The Lot check (owner's decision, 2026-12-08): right after a Customer asks for a refund, each item's lot code is asked of
 * IMS, and a Return with a code IMS does not have, or that holds another product, is rejected at once. Since 2026-12-11
 * the expiry date the Customer read off the label must match IMS's too: when it matches none of the Return's lots, the
 * Return is rejected (one date covers the whole Return, so two lots with different dates still pass on either). A deterministic
 * rule, not AI. When IMS cannot be asked, or an item has no code, the Return waits for a Manager as before; it only ever
 * rejects a Return still Pending Review.
 */
export const LOT_CHECK_ACTOR: ReturnActor = { type: "system", id: LOT_CHECK_ACTOR_ID, name: "Lot check" };
export const LOT_CHECK_AUDIT_ACTOR = processActor("lot-check", "Lot check");

const REJECTING: LotCheck["result"][] = ["not-found", "other-product"];

export type LotFailure =
  | { productName: string; lotCode: string; result: "not-found" | "other-product" }
  | { productName: string; lotCode: string; result: "expiry-mismatch"; customerExpiryDate: string; imsExpiryDate: string };

/** A label date (YYYY-MM-DD) as the Customer reads it, like "15 Dec 2026". */
export function formatLabelDate(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Manila" })
    .format(new Date(`${day.slice(0, 10)}T00:00:00+08:00`));
}

function failureLine(failure: LotFailure): string {
  if (failure.result !== "expiry-mismatch") {
    return failure.result === "not-found"
      ? `${failure.productName}: lot code ${failure.lotCode} is not in our records.`
      : `${failure.productName}: lot code ${failure.lotCode} belongs to a different product.`;
  }
  return `${failure.productName}: the expiry date you entered (${formatLabelDate(failure.customerExpiryDate)}) does not match lot ${failure.lotCode} (${formatLabelDate(failure.imsExpiryDate)}).`;
}

function auditLine(failure: LotFailure): string {
  if (failure.result === "expiry-mismatch") {
    return `${failure.productName} lot ${failure.lotCode} expires ${failure.imsExpiryDate} in IMS, Customer entered ${failure.customerExpiryDate}`;
  }
  return `${failure.productName} lot ${failure.lotCode} ${failure.result === "not-found" ? "not found in IMS" : "holds another product"}`;
}

/** The reason the Customer reads in the rejection notice and email. */
export function lotRejectionReason(failures: LotFailure[]): string {
  const onlyExpiry = failures.every((failure) => failure.result === "expiry-mismatch");
  return [onlyExpiry
    ? "We could not match the expiry date you entered to the product you received."
    : "We could not match the lot code you entered to the product you received.", ...failures.map(failureLine),
  onlyExpiry
    ? "Check the lot code and expiry date printed on the label and send a new refund request."
    : "Check the code printed on the label and send a new refund request."].join(" ");
}

/**
 * The checks that reject the Return: any unknown lot or another product's lot, and the expiry mismatches when the
 * Customer's date matches none of the found lots (a mixed Return whose date fits one lot is left for a Manager).
 */
function rejecting(checks: LotCheck[]): LotCheck[] {
  const wrongLot = checks.filter((check) => REJECTING.includes(check.result) && check.lotCode);
  if (wrongLot.length) return wrongLot;
  const mismatched = checks.filter((check) => check.result === "expiry-mismatch" && check.lotCode);
  const anyMatch = checks.some((check) => check.result === "found" && check.expiryDate && check.customerExpiryDate);
  return mismatched.length && !anyMatch ? mismatched : [];
}

export function createLotAutoReject<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, ims: ImsLots = imsLots(), deps: { now?: () => Date } = {},
) {
  return {
    /** Checks one Return's lot codes and rejects it when one fails. Never throws: an error leaves the Return waiting. */
    async run(returnId: number) {
      try {
        const checks = await createReturnLots(db, ims).check(returnId);
        const failing = rejecting(checks);
        if (!failing.length) return { rejected: false as const, checks };
        const items = await db.select({ orderLineId: orderReturnItems.orderLineId, productName: orderReturnItems.productName })
          .from(orderReturnItems).where(eq(orderReturnItems.returnId, returnId));
        const failures: LotFailure[] = failing.map((check): LotFailure => {
          const productName = items.find((item) => item.orderLineId === check.orderLineId)?.productName ?? "An item";
          if (check.result === "expiry-mismatch") {
            return { productName, lotCode: check.lotCode!, result: "expiry-mismatch", customerExpiryDate: check.customerExpiryDate!, imsExpiryDate: check.expiryDate! };
          }
          return { productName, lotCode: check.lotCode!, result: check.result as "not-found" | "other-product" };
        });
        const declineReason = lotRejectionReason(failures);
        const updated = await createReturnStore(db, deps).transition(returnId, LOT_CHECK_ACTOR, { status: "declined", declineReason });
        const audit: AuditInput = {
          actor: LOT_CHECK_AUDIT_ACTOR, action: "return.declined", outcome: "success",
          target: { type: "return", id: String(returnId), display_name: `RMA-${returnId}` },
          description: `Lot check rejected Return RMA-${returnId}: ${failures.map(auditLine).join("; ")}.`,
          customer_description: `Your refund request RMA-${returnId} was rejected: ${failures.every((f) => f.result === "expiry-mismatch")
            ? "the expiry date" : "a lot code"} did not match our records.`,
          metadata: { orderId: updated.orderId, automatic: true, failures },
          idempotency_key: `return:${returnId}:lot-check-declined`,
        };
        return { rejected: true as const, checks, updated, audit };
      } catch (error) {
        // Already decided or cancelled by someone else: nothing to do. Anything else leaves it for a Manager.
        if (!(error instanceof ReturnTransitionError)) console.error(`Lot check for Return ${returnId} failed`, error);
        return { rejected: false as const, checks: [] };
      }
    },
  };
}
