/** Cash on Delivery is only for Orders whose items, after discounts, come to ₱1,000 or less. The delivery fee is not counted: it is often still pending at placement. */
export const COD_LIMIT_IN_CENTAVOS = 100000;

const limitLabel = "₱1,000";

/** The shop's note under the payment choices. */
export const COD_LIMIT_NOTE = `We accept Cash on Delivery (COD) for orders ${limitLabel} and below. For orders above ${limitLabel}, we require Online payment.`;

/** Shown on the disabled Cash on Delivery choice. */
export const COD_LIMIT_HINT = `For orders ${limitLabel} and below.`;

/** Why an Order over the limit cannot be Cash on Delivery. */
export const COD_OVER_LIMIT_MESSAGE = `Cash on Delivery is only for orders ${limitLabel} and below. Please pay with GCash.`;

/** Amounts are centavos, after discounts and without the delivery fee. A subtotal equal to the limit is allowed. */
export function codAllowed(subtotalAfterDiscountsInCentavos: number): boolean {
  return subtotalAfterDiscountsInCentavos <= COD_LIMIT_IN_CENTAVOS;
}
