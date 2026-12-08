import { eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { processActor, type AuditInput } from "../audit/record";
import { orderReturnItems } from "../db/schema";
import { createReturnLots, imsLots, type ImsLots, type LotCheck } from "./return-lots";
import { createReturnStore, LOT_CHECK_ACTOR_ID, ReturnTransitionError, type ReturnActor } from "./returns";

/**
 * The Lot check (owner's decision, 2026-12-08): right after a Customer asks for a refund, each item's lot code is asked of
 * IMS, and a Return with a code IMS does not have, or that holds another product, is rejected at once. A deterministic
 * rule, not AI. When IMS cannot be asked, or an item has no code, the Return waits for a Manager as before; it only ever
 * rejects a Return still Pending Review.
 */
export const LOT_CHECK_ACTOR: ReturnActor = { type: "system", id: LOT_CHECK_ACTOR_ID, name: "Lot check" };
export const LOT_CHECK_AUDIT_ACTOR = processActor("lot-check", "Lot check");

const REJECTING: LotCheck["result"][] = ["not-found", "other-product"];

export type LotFailure = { productName: string; lotCode: string; result: "not-found" | "other-product" };

/** The reason the Customer reads in the rejection notice and email. */
export function lotRejectionReason(failures: LotFailure[]): string {
  const lines = failures.map(({ productName, lotCode, result }) => result === "not-found"
    ? `${productName}: lot code ${lotCode} is not in our records.`
    : `${productName}: lot code ${lotCode} belongs to a different product.`);
  return ["We could not match the lot code you entered to the product you received.", ...lines,
    "Check the code printed on the label and send a new refund request."].join(" ");
}

export function createLotAutoReject<T extends PgQueryResultHKT, S extends Record<string, unknown>>(
  db: PgDatabase<T, S>, ims: ImsLots = imsLots(), deps: { now?: () => Date } = {},
) {
  return {
    /** Checks one Return's lot codes and rejects it when one fails. Never throws: an error leaves the Return waiting. */
    async run(returnId: number) {
      try {
        const checks = await createReturnLots(db, ims).check(returnId);
        const failing = checks.filter((check) => REJECTING.includes(check.result) && check.lotCode);
        if (!failing.length) return { rejected: false as const, checks };
        const items = await db.select({ orderLineId: orderReturnItems.orderLineId, productName: orderReturnItems.productName })
          .from(orderReturnItems).where(eq(orderReturnItems.returnId, returnId));
        const failures: LotFailure[] = failing.map((check) => ({
          productName: items.find((item) => item.orderLineId === check.orderLineId)?.productName ?? "An item",
          lotCode: check.lotCode!, result: check.result as LotFailure["result"],
        }));
        const declineReason = lotRejectionReason(failures);
        const updated = await createReturnStore(db, deps).transition(returnId, LOT_CHECK_ACTOR, { status: "declined", declineReason });
        const audit: AuditInput = {
          actor: LOT_CHECK_AUDIT_ACTOR, action: "return.declined", outcome: "success",
          target: { type: "return", id: String(returnId), display_name: `RMA-${returnId}` },
          description: `Lot check rejected Return RMA-${returnId}: ${failures.map((f) => `${f.productName} lot ${f.lotCode} ${f.result === "not-found" ? "not found in IMS" : "holds another product"}`).join("; ")}.`,
          customer_description: `Your refund request RMA-${returnId} was rejected: a lot code did not match our records.`,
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
