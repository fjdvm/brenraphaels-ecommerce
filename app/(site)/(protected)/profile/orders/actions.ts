"use server";


import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { customerIdentity, orderTarget, recordCustomerAudit } from "@/lib/audit/record";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { requestFailedDeliveryRefund } from "@/lib/orders/failed-delivery-refund";
import { CancelRequestError } from "@/lib/orders/cancel-requests";
import {
  OrderFeedbackAlreadySubmittedError,
  OrderFeedbackNotAvailableError,
  createOrderFeedbackStore,
} from "@/lib/orders/feedback";
import { scheduleStaffSignal } from "@/lib/notifications/staff-signal";
import { queueFeedbackThankYou } from "@/lib/notifications/gateway";
import { orderFeedbackInput } from "@/lib/orders/feedback-input";
import { createOrderReceiptStore, OrderReceiptConflictError, OrderReceiptNotFoundError } from "@/lib/orders/receipt";
import { createOrderStore, OrderStatusUpdateError, OrderTransitionError, PackingStartedError, type CustomerCancelOutcome } from "@/lib/orders/orders";
import { closeOpenInvoices } from "@/lib/orders/close-invoices";
import { sendOrderCancelledEmail } from "@/lib/email/order-cancelled-email";
import { publishAfterCommit, publishCustomerOrderEvent } from "@/lib/orders/live-events";
import { createStockReservations } from "@/lib/orders/stock-reservations";
import { liveOrdersUrl } from "@/lib/orders/live";
import { messageTextPattern, multilineTextField, positiveIntegerField } from "@/lib/validators/fields";
import { OnlinePaymentError, startOnlinePayment } from "@/lib/orders/online-payment";
import { createXenditClient, xenditConfig } from "@/lib/payments/xendit";
import { reconcilePendingPayments } from "@/lib/orders/settle-invoice";
import { siteUrl } from "@/lib/site/site-url";

export type OrderFeedbackState = {
  fieldErrors?: Record<string, string[] | undefined>;
  message?: string;
  submitted?: boolean;
};

export type OrderCancellationState = {
  /** To ship: the request now waits for a Manager. */
  requested?: boolean;
  /** Packing started before the request arrived: the Customer is pointed to "Contact us". */
  packingStarted?: boolean;
  /** To pay: the Order is cancelled. */
  cancelled?: boolean;
  message?: string;
};

export type OrderReceivedState = {
  received?: boolean;
  message?: string;
};

const cancellationInput = z.object({
  orderId: positiveIntegerField("Order ID"),
  reason: multilineTextField("Reason", {
    max: 1000, pattern: messageTextPattern, requiredMessage: "Tell us why you are cancelling.",
    patternMessage: "Enter a reason without invisible characters",
  }),
});

/**
 * The Customer's Cancel (owner's decision, 2026-12-06). To pay: the Order is cancelled at once and the Customer emailed.
 * To ship: a request a Manager decides; CREOMS is signalled so the Managers are emailed. To receive onward: refused.
 */
export async function cancelOrder(
  _previousState: OrderCancellationState,
  formData: FormData,
): Promise<OrderCancellationState> {
  void _previousState;
  const parsed = cancellationInput.safeParse({ orderId: formData.get("orderId"), reason: formData.get("reason") });
  if (!parsed.success) return { message: parsed.error.issues.find((i) => i.path[0] === "reason")?.message ?? "We couldn't send your request. Please try again." };

  const customer = await requireCustomer();
  const store = createOrderStore(getDatabase());
  let outcome: CustomerCancelOutcome;
  try {
    outcome = await store.cancelByCustomer(customer.userId, parsed.data.orderId, parsed.data.reason);
  } catch (error) {
    if (error instanceof PackingStartedError) return { message: error.message, packingStarted: true };
    if (error instanceof OrderTransitionError) {
      return { message: "This Order is already on its way, so it can no longer be cancelled. If something is wrong when it arrives, request a refund." };
    }
    if (error instanceof OrderStatusUpdateError) return { message: error.message };
    console.error("Cancelling the Order failed", error);
    return { message: "We couldn't cancel your Order. Please try again." };
  }

  scheduleOrdersChanged();
  revalidatePath("/profile/orders");
  if (outcome.outcome === "requested") {
    // The "request received" email waits in the outbox, which the stock-reservations job sends within minutes.
    if (!outcome.replayed) scheduleStaffSignal("Order");
    return { requested: true };
  }
  const order = outcome.order;
  after(async () => {
    // To pay: close the Xendit invoice so it stops taking money. If Xendit refuses, the cancel still stands.
    const config = xenditConfig();
    await closeOpenInvoices(getDatabase(), config ? createXenditClient(config) : null, order.id);
    try {
      const recipient = await store.customerEmailForOrder(order.id);
      if (recipient) await sendOrderCancelledEmail(recipient, order);
    } catch (error) { console.error("Order-cancelled email could not be sent", error); }
    try { await createStockReservations(getDatabase()).sendPending(); } catch (error) { console.error("Cancellation audit stays queued for the cron job", error); }
    await publishAfterCommit(Promise.resolve(customer.userId), { type: "order.updated", orderId: String(order.id) }, publishCustomerOrderEvent);
  });
  return { cancelled: true };
}

/** Takes back a waiting cancellation request so the Order carries on. */
export async function withdrawCancelRequest(orderId: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const id = positiveIntegerField("Order ID").safeParse(String(orderId));
  if (!id.success) return { ok: false, message: "We couldn't find that Order." };
  const customer = await requireCustomer();
  try {
    await createOrderStore(getDatabase()).withdrawCancel(customer.userId, id.data);
  } catch (error) {
    if (error instanceof CancelRequestError) return { ok: false, message: error.message };
    console.error("Withdrawing cancellation request failed", error);
    return { ok: false, message: "We couldn't withdraw your request. Please try again." };
  }
  scheduleOrdersChanged();
  revalidatePath("/profile/orders");
  return { ok: true };
}

/**
 * "Request refund" after an unreachable failed delivery (owner's decision, 2026-12-07): opens the same cancellation a Manager
 * approves. Not optimistic: it starts a refund.
 */
export async function requestRefundForFailedDelivery(orderId: number): Promise<{ ok: true } | { ok: false; message: string }> {
  const id = positiveIntegerField("Order ID").safeParse(String(orderId));
  if (!id.success) return { ok: false, message: "We couldn't find that Order." };
  const customer = await requireCustomer();
  const db = getDatabase();
  let result;
  try {
    const identity = await customerIdentity(customer.userId, db as never);
    result = await requestFailedDeliveryRefund(db, { orderId: id.data, customerId: customer.userId, customerName: identity.display_name });
  } catch (error) {
    console.error("Requesting a failed-delivery refund failed", error);
    return { ok: false, message: "We couldn't send your request. Please try again." };
  }
  if (!result.ok) return { ok: false, message: result.message };
  scheduleOrdersChanged();
  revalidatePath("/profile/orders");
  return { ok: true };
}

/** Accepts one Customer-owned feedback response for a delivered Order. */
export async function submitOrderFeedback(
  _previousState: OrderFeedbackState,
  formData: FormData,
): Promise<OrderFeedbackState> {
  const parsed = orderFeedbackInput.safeParse({
    orderId: formData.get("orderId"),
    rating: formData.get("rating"),
    comment: formData.get("comment"),
  });
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const customer = await requireCustomer();
  try {
    await createOrderFeedbackStore(getDatabase(), { queueThankYou: queueFeedbackThankYou }).submit(
      customer.userId,
      parsed.data,
      customer.email,
    );
  } catch (error) {
    if (error instanceof OrderFeedbackNotAvailableError || error instanceof OrderFeedbackAlreadySubmittedError) {
      return { message: error.message };
    }
    console.error("Saving Order Feedback failed", error);
    return { message: "We couldn't save your Feedback. Please try again." };
  }

  // #841: the rating, never the comment's text.
  await recordCustomerAudit(customer, "order.feedback_submitted", `Rated Order #${parsed.data.orderId} ${parsed.data.rating} of 5.`,
    { target: orderTarget(parsed.data.orderId), metadata: { rating: parsed.data.rating }, idempotency_key: `order:${parsed.data.orderId}:feedback` });
  if (parsed.data.rating <= 3) scheduleStaffSignal("Feedback");
  revalidatePath("/profile/orders");
  return { submitted: true };
}

/** Irreversible: ends the Customer's right to a Return on a delivered Order. */
export async function markOrderReceived(orderId: number): Promise<OrderReceivedState> {
  const parsed = positiveIntegerField("Order ID").safeParse(String(orderId));
  if (!parsed.success) return { message: "We couldn't mark this Order received. Please try again." };

  const customer = await requireCustomer();
  try {
    await createOrderReceiptStore(getDatabase()).markReceived(customer.userId, parsed.data);
  } catch (error) {
    if (error instanceof OrderReceiptNotFoundError || error instanceof OrderReceiptConflictError) {
      return { message: error.message };
    }
    console.error("Order could not be marked received", error);
    return { message: "We couldn't mark this Order received. Please try again." };
  }

  await recordCustomerAudit(customer, "order.received_confirmed", `Confirmed receiving Order #${parsed.data}.`,
    { target: orderTarget(parsed.data), idempotency_key: `order:${parsed.data}:received` });
  revalidatePath("/profile/orders");
  revalidatePath("/profile/delivery", "layout");
  scheduleOrdersChanged();
  return { received: true };
}

/** The address for the signed-in Customer's live Orders line, or null when it cannot be issued; the page then just stays as loaded. */
export async function ordersLiveUrl(): Promise<string | null> {
  const customer = await requireCustomer();
  try {
    return await liveOrdersUrl(customer.userId);
  } catch (error) {
    console.error("Live Orders pass could not be issued", error);
    return null;
  }
}

/**
 * Sends the Customer to Xendit's secure page to pay a confirmed Order. The amount is the total the shop confirmed; Xendit then
 * tells us by webhook, and the Order turns Paid by itself. Nothing is charged here.
 */
export async function payOrderOnline(orderId: number): Promise<{ ok: true; invoiceUrl: string } | { ok: false; message: string }> {
  const customer = await requireCustomer();
  const id = positiveIntegerField("Order ID").safeParse(String(orderId));
  if (!id.success) return { ok: false, message: "Order was not found." };
  const config = xenditConfig();
  if (!config) return { ok: false, message: "Online payment is unavailable right now. Please try again later." };
  try {
    // A payment Xendit took but has not told us about yet must not open a second payment page.
    const settled = await reconcilePendingPayments(getDatabase(), createXenditClient(config), { orderIds: [id.data], customerId: customer.userId });
    if (settled.length > 0) {
      revalidatePath("/profile/orders");
      return { ok: false, message: "Your payment already went through. Your Order is now To ship." };
    }
    const { invoiceUrl } = await startOnlinePayment(getDatabase(), createXenditClient(config), {
      customerId: customer.userId,
      orderId: id.data,
      customerEmail: customer.email,
      returnUrl: `${siteUrl()}/checkout/placed/${id.data}`,
    });
    await recordCustomerAudit(customer, "payment.invoice_created", `Opened Xendit's payment page for Order #${id.data}.`, { target: orderTarget(id.data) });
    return { ok: true, invoiceUrl };
  } catch (error) {
    if (error instanceof OnlinePaymentError) return { ok: false, message: error.message };
    console.error("Xendit invoice could not be opened", error);
    return { ok: false, message: "We couldn't open the payment page. Please try again in a moment." };
  }
}
