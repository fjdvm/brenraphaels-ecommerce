/** Safe to import from client components: no server-only imports. */
export const paymentMethods = ["cash-on-delivery", "qrph", "gcash", "maya", "bank-transfer"] as const;
/**
 * Methods paid before the Order ships, on Xendit's page. QR Ph is the one checkout offers (owner's decision,
 * 2026-12-12); GCash, Maya and bank transfer are retired for new Orders but stay readable on older ones.
 */
export const prepaidMethods = ["qrph", "gcash", "maya", "bank-transfer"] as const;
/** The prepaid methods a Customer can still choose at checkout. */
export const checkoutPrepaidMethods = ["qrph"] as const;
/** After this many rejected proofs, only a Manager can approve the Order. */
export const MANAGER_AFTER_REJECTIONS = 3;
/** The third rejected proof locks the Customer out: no more submissions, a Manager decides. */
export const isLockedForManager = (rejections: number | undefined) => (rejections ?? 0) >= MANAGER_AFTER_REJECTIONS;
export type PaymentMethod = (typeof paymentMethods)[number];
export const isPrepaid = (method: string): method is (typeof prepaidMethods)[number] => (prepaidMethods as readonly string[]).includes(method);

/** Whether each method may be chosen at checkout right now. Cash on Delivery has no account, so it is always on. */
export type PaymentAvailability = Record<PaymentMethod, boolean>;
/** Checkout offers Cash on Delivery and QR Ph; the retired methods are never offered again. */
export const ALL_PAYMENT_METHODS_AVAILABLE: PaymentAvailability = { "cash-on-delivery": true, qrph: true, gcash: false, maya: false, "bank-transfer": false };
