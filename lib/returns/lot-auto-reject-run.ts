import { after } from "next/server";

import { recordAudit } from "../audit/record";
import { getDatabase } from "../db";
import { postToGateway } from "../gateway";
import { publishAfterCommit, publishCustomerOrderEvent } from "../orders/live-events";
import { createLotAutoReject } from "./lot-auto-reject";
import { notifyReturnChange } from "./return-notices";

/**
 * Runs the Lot check for a Return the Customer just sent, inside `after()`: rejects it when a lot code fails, then tells
 * the Customer (notice and email), CREOMS (signals) and the audit logs. Never throws.
 */
export async function rejectUnknownLots(returnId: number): Promise<void> {
  const db = getDatabase();
  const outcome = await createLotAutoReject(db).run(returnId);
  if (!outcome.rejected) return;
  const { updated, audit } = outcome;
  await recordAudit(audit, db as never, { wait: true });
  await publishAfterCommit(updated.customerId, { type: "return.updated", orderId: String(updated.orderId), returnId: String(updated.id) }, publishCustomerOrderEvent);
  await notifyReturnChange(db, updated);
  const signals = await Promise.allSettled([
    postToGateway("/notifications/orders/changed", {}, "Staff Orders signal"),
    postToGateway("/creoms/notifications/signal", { kind: "Return" }, "Return signal"),
  ]);
  for (const signal of signals) if (signal.status === "rejected") console.error("Lot check signal could not be sent", signal.reason);
}

/** Call after the Return is saved: the Lot check runs once the response is sent, so the Customer never waits for IMS. */
export function scheduleLotCheck(returnId: number): void {
  try {
    after(() => rejectUnknownLots(returnId));
  } catch (error) {
    console.error("Lot check could not be scheduled", error);
  }
}
