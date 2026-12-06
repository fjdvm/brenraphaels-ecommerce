import { getDatabase } from "../db";
import { createOrderStore, type Order } from "../orders/orders";
import { sendOrderDeliveryConfirmedEmail } from "./order-delivery-confirmed-email";
import { sendOrderOnlineDeliveryConfirmedEmail } from "./order-online-delivery-confirmed-email";
import { sendOrderOnlinePickupConfirmedEmail } from "./order-online-pickup-confirmed-email";
import { sendOrderPickupConfirmedEmail } from "./order-pickup-confirmed-email";
import { ORDER_CANCELLED_BY_SHOP_EMAIL_KIND, sendOrderCancelledByShopEmail } from "./order-rejected-email";
import { DELIVERY_EMAIL_KINDS, loadDeliveryEmailBooking, sendDeliveryEmail, type DeliveryEmailKind } from "./delivery-emails";
import { FULFILMENT_EMAIL_KINDS, sendFulfilmentEmail, type FulfilmentEmailKind } from "./fulfilment-emails";
import { PAYMENT_EMAIL_KINDS, sendPaymentEmail, type PaymentEmailKind } from "./payment-emails";
import { loadRefundEmail, REFUND_EMAIL_KINDS, sendRefundEmail, type RefundEmailKind } from "./refund-emails";
import { loadRefundedReturn, RETURN_REFUNDED_EMAIL_KIND, sendReturnRefundedEmail } from "./return-refunded-email";
import { resendFailedEmail, retryDueEmails, type ResendResult } from "./outcomes";

const senders: Record<string, (recipient: string, order: Order, email?: { id: string }, occurrence?: string) => Promise<{ messageId?: string } | void>> = {
  "pickup-confirmed": sendOrderPickupConfirmedEmail,
  "online-pickup-confirmed": sendOrderOnlinePickupConfirmedEmail,
  "delivery-confirmed": sendOrderDeliveryConfirmedEmail,
  "online-delivery-confirmed": sendOrderOnlineDeliveryConfirmedEmail,
  [ORDER_CANCELLED_BY_SHOP_EMAIL_KIND]: sendOrderCancelledByShopEmail,
  ...Object.fromEntries(PAYMENT_EMAIL_KINDS.map((kind) => [kind, (recipient: string, order: Order, email?: { id: string }) => sendPaymentEmail(kind as PaymentEmailKind, recipient, order, email)])),
  ...Object.fromEntries(FULFILMENT_EMAIL_KINDS.map((kind) => [kind, (recipient: string, order: Order, email?: { id: string }) => sendFulfilmentEmail(kind as FulfilmentEmailKind, recipient, order, email)])),
};

/** Sends the stored kind of confirmation email again from the Order as it is now. Throws when it cannot be built. */
export async function resendOrderEmail(orderId: number, kind: string, db = getDatabase(), email?: { id: string }, occurrence = "") {
  if (kind === RETURN_REFUNDED_EMAIL_KIND) {
    // One email per Return: the occurrence is the Return's id, and what it says is read from the saved Return.
    const refund = await loadRefundedReturn(db, Number(occurrence));
    const recipient = await createOrderStore(db).customerEmailForOrder(orderId);
    if (!refund || refund.orderId !== orderId) throw new Error("The refunded Return was not found.");
    if (!recipient) throw new Error("The Customer has no email address.");
    return sendReturnRefundedEmail(recipient, refund, email);
  }
  if ((DELIVERY_EMAIL_KINDS as readonly string[]).includes(kind)) {
    // One email per Lalamove booking (and rider): the occurrence names the booking, read as it is saved now.
    const booking = await loadDeliveryEmailBooking(db, occurrence);
    const recipient = await createOrderStore(db).customerEmailForOrder(orderId);
    if (!booking || booking.orderId !== orderId) throw new Error("The Lalamove booking was not found.");
    if (!recipient) throw new Error("The Customer has no email address.");
    return sendDeliveryEmail(kind as DeliveryEmailKind, recipient, booking, email);
  }
  if ((REFUND_EMAIL_KINDS as readonly string[]).includes(kind)) {
    // One email per refund per kind: the occurrence is the refund's id, and what it says is read from the saved refund.
    const refund = await loadRefundEmail(db, occurrence);
    const recipient = await createOrderStore(db).customerEmailForOrder(orderId);
    if (!refund || refund.orderId !== orderId) throw new Error("The refund was not found.");
    if (!recipient) throw new Error("The Customer has no email address.");
    return sendRefundEmail(kind as RefundEmailKind, recipient, refund, email);
  }
  const send = senders[kind];
  if (!send) throw new Error(`Unknown email kind ${kind}`);
  const store = createOrderStore(db);
  const [order, recipient] = await Promise.all([store.getById(orderId), store.customerEmailForOrder(orderId)]);
  if (!order) throw new Error("Order was not found.");
  if (!recipient) throw new Error("The Customer has no email address.");
  return send(recipient, order, email, occurrence);
}

/** A Staff or Manager Resend of one failed email occurrence. Reconciles first; never sends twice; never touches the Order. */
export async function resendStaffEmail(orderId: number, kind: string, occurrence: string, db = getDatabase()): Promise<ResendResult> {
  return resendFailedEmail(orderId, kind, occurrence, (email) => resendOrderEmail(orderId, kind, db, email, occurrence), db);
}

/** Entry point for the scheduled job. The Order stays confirmed whatever happens here. */
export function retryFailedOrderEmails(db = getDatabase()) {
  return retryDueEmails((orderId, kind, occurrence, email) => resendOrderEmail(orderId, kind, db, email, occurrence), db);
}
