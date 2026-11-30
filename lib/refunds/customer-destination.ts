import { and, eq } from "drizzle-orm";

import { customerRefundDestinations, orderRefunds } from "@/lib/db/schema";
import type { RefundDestination } from "@/lib/returns/refund-destination";

import { RefundRefused, sendWaitingRefunds, type RefundDeps } from "./issue-refund";
import type { Refund } from "./store";

/** The Customer's own refund, or null: another Customer's refund is "not found", never "forbidden". */
export async function customerRefund(deps: Pick<RefundDeps, "db">, customerId: string, refundId: string): Promise<Refund | null> {
  const [refund] = await deps.db.select().from(orderRefunds).where(and(eq(orderRefunds.id, refundId), eq(orderRefunds.customerId, customerId)));
  return refund ?? null;
}

/**
 * The Customer says where a waiting refund goes. The account is saved as their refund destination (the pre-fill for
 * their next Return too), then every refund that waited for it is sent.
 */
export async function giveRefundDestination(deps: RefundDeps, customerId: string, refundId: string, destination: RefundDestination): Promise<Refund> {
  const refund = await customerRefund(deps, customerId, refundId);
  if (!refund) throw new RefundRefused("Refund not found.", 404);
  if (refund.status !== "waiting-destination") throw new RefundRefused("This refund no longer needs your account details.");
  const saved = { ...destination, confirmedAt: new Date() };
  await deps.db.insert(customerRefundDestinations).values({ customerId, ...saved })
    .onConflictDoUpdate({ target: customerRefundDestinations.customerId, set: saved });
  const sent = await sendWaitingRefunds(deps, customerId);
  return sent.find((r) => r.id === refundId) ?? (await customerRefund(deps, customerId, refundId))!;
}
