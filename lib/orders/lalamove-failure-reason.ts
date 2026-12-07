// Kept free of database imports so client components can use it.

/**
 * Lalamove's "unable to deliver" (owner's decision, 2026-12-06). The reason is the Customer's fault, so cancelling after it
 * keeps the delivery fee (`CUSTOMER_FAULT_REASONS`); CREOMS keeps the same words.
 */
export const LALAMOVE_FAILED_REASON = "Recipient unreachable";

/**
 * "Recipient unreachable" opens no cancellation (owner's decision, 2026-12-07): the payment stays, the Order stays dispatched
 * under Failed, and the Customer requests the refund themselves. Every other reason opens it at once.
 */
export const isUnreachable = (reason: string) => reason === LALAMOVE_FAILED_REASON;
