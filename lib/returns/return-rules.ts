/**
 * Which Orders a Customer may return (owner's decision, 2026-12-06). Returns are refund-only and asked for only on
 * Orders paid online through Xendit, after delivery. Cash on Delivery Returns are hidden, not retired: their code
 * (refunding collected cash through a Xendit payout) stays, switched off here. Pure, so the browser can use it too.
 */
export const COD_RETURNS_ENABLED = false;

export const onlineReturnMethods = ["qrph", "gcash", "maya", "bank-transfer"] as const;

/** True when a Customer may ask for a Return on an Order paid this way. */
export function returnsOpenFor(paymentMethod: string, codEnabled = COD_RETURNS_ENABLED): boolean {
  if (paymentMethod === "cash-on-delivery") return codEnabled;
  return (onlineReturnMethods as readonly string[]).includes(paymentMethod);
}

export const returnsClosedMessage = "Refunds are available for Orders paid online.";
