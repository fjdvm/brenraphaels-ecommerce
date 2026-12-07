/**
 * A copy of the Ecommerce Actions in the audit-logs catalog (`src/audit-events/catalog.ts` in
 * fjdvm/brenraphaels-audit-logs). The service refuses an Action it does not list with 400, so every Action the storefront
 * sends must be here and in the service first; `__tests__/audit-catalog.test.ts` keeps the code and this copy in step.
 */
export const ecommerceActions = [
  // Kept so earlier events stay valid.
  "customer.address_changed", "order.cancelled", "order.packed", "order.stock_reserved", "order.stock_released",
  "feedback.request_sent", "senior_pwd.id_uploaded",
  // Account and sign-in.
  "customer.signed_up", "customer.welcome_email_sent", "customer.returned", "customer.welcome_back_email_sent",
  "customer.signed_in", "customer.sign_in_failed", "customer.signed_out",
  "customer.password_changed", "customer.password_reset_requested", "customer.password_reset_completed",
  "customer.email_verified", "customer.verification_resent", "customer.profile_completed", "customer.profile_updated",
  "customer.address_added", "customer.address_updated", "customer.address_removed", "customer.default_address_set",
  "customer.account_deleted",
  // Orders and payment.
  "order.placed", "order.expired", "order.cancel_requested", "order.cancel_request_withdrawn",
  "order.received_confirmed", "order.feedback_submitted",
  "payment.invoice_created", "payment.completed", "payment.expired",
  "refund.succeeded", "refund.failed", "payout.succeeded", "payout.failed",
  // Delivery reported by the courier.
  "delivery.status_changed", "delivery.completed_by_courier",
  // Returns.
  "return.requested", "return.evidence_uploaded", "return.cancelled",
  // Support and the Order assistant.
  "support_ticket.opened", "support_ticket.message_sent", "support_ticket.completed", "support_ticket.reopened",
  "support_ticket.auto_completed", "support_ticket.returned_from_hold", "contact.message_sent", "assistant.handoff_sent",
  // Housekeeping and notifications.
  "assistant_chat.purged", "delivery_photo.purged", "careers_account.purged", "careers_account.deleted_on_request", "customer_notification.sent", "customer_notification.failed",
] as const;

export const ECOMMERCE_ACTIONS: ReadonlySet<string> = new Set(ecommerceActions);
