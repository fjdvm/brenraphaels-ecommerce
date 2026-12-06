/**
 * Lalamove's "unable to deliver" (owner's decision, 2026-12-06). The reason is the Customer's fault, so cancelling after it
 * keeps the delivery fee (`CUSTOMER_FAULT_REASONS`); CREOMS keeps the same words.
 */
export const LALAMOVE_FAILED_REASON = "Recipient unreachable";

export const LALAMOVE_FAILED_MESSAGE =
  "The rider couldn't reach you at the delivery address, so your order is coming back to us. You can request a refund, or ask us to deliver it again for a new delivery fee.";

/** The reason saved on a Customer's refund request after a failed delivery; Managers read it in Approvals. */
export const FAILED_DELIVERY_REFUND_REASON = "The delivery failed and I'd like a refund instead of a redelivery.";
