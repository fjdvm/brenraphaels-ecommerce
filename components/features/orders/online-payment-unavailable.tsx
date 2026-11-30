/**
 * GCash, Maya and bank Orders are paid only on Xendit's secure page. When the storefront cannot offer it (Xendit is not
 * set up), the Customer is told so plainly; there is no other way to send a payment.
 */
export function OnlinePaymentUnavailable() {
  return (
    <p className="border border-line bg-surface-soft p-4 text-sm tracking-[0.35px] text-body" data-testid="online-payment-unavailable" role="status">
      <span className="font-medium text-ink">Online payment is unavailable right now. </span>Please try again later, or contact us and we&apos;ll help you complete your Order.
    </p>
  );
}
