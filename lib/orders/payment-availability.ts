import { xenditConfig } from "@/lib/payments/xendit";

import { ALL_PAYMENT_METHODS_AVAILABLE, type PaymentAvailability } from "./payment-methods";

/** What checkout offers when CREOMS cannot be asked: only Cash on Delivery, so no Customer pays into an account that may be off. */
export const COD_ONLY: PaymentAvailability = { "cash-on-delivery": true, gcash: false, maya: false, "bank-transfer": false };

/**
 * Which methods checkout offers. GCash, Maya and bank Orders are paid only on Xendit's page (owner's decision, 2026-11-30:
 * manual payment proofs are retired), so without Xendit only Cash on Delivery is offered. Nothing here calls out or polls.
 */
export async function fetchPaymentAvailability(): Promise<PaymentAvailability> {
  if (xenditConfig()) return ALL_PAYMENT_METHODS_AVAILABLE;
  console.error("Payment methods: Xendit is not set up, offering Cash on Delivery only.");
  return COD_ONLY;
}
