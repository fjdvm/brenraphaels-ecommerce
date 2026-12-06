import type { RefundStatus } from "@/lib/db/schema";

export type RefundEvent = "xendit-pending" | "xendit-succeeded" | "xendit-failed" | "retry" | "destination-saved" | "manual" | "switch-to-payout";

/**
 * The only moves a refund makes. Null means "ignore": a repeated or late webhook never moves a settled refund
 * backwards, and a refund is sent again only from failed.
 */
const MOVES: Partial<Record<RefundStatus, Partial<Record<RefundEvent, RefundStatus>>>> = {
  "waiting-destination": { "destination-saved": "pending", manual: "manual-done" },
  pending: { "xendit-succeeded": "succeeded", "xendit-failed": "failed" },
  // A refused GCash or Maya refund can become a payout to an account the Customer gives (epic-crms#914).
  failed: { retry: "pending", manual: "manual-done", "switch-to-payout": "waiting-destination" },
};

export function nextStatus(current: RefundStatus, event: RefundEvent): RefundStatus | null {
  return MOVES[current]?.[event] ?? null;
}
