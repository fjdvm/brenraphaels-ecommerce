"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { addPickedAddress, createAddressStore, customerAddressSchema } from "@/lib/customer/addresses";
import { DEFAULT_COUNTRY, resolveAddress } from "@/lib/psgc";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { sendOrderPlacedEmail, sendPayOnlineEmail } from "@/lib/email/order-placed-email";
import { scheduleOrdersChanged } from "@/lib/orders/staff-signal";
import { sendOrderPlacedSignal } from "@/lib/notifications/gateway";
import { fetchPaymentAvailability } from "@/lib/orders/payment-availability";
import { PAYMENT_LABELS } from "@/lib/orders/payment-details";
import { isPrepaid } from "@/lib/orders/payment-methods";
import { COD_ENABLED, COD_OFF_MESSAGE } from "@/lib/orders/cod";
import { isInDeliveryArea, OUTSIDE_DELIVERY_AREA_MESSAGE } from "@/lib/orders/delivery-area";
import { createCartStore } from "@/lib/orders/cart";
import { onlySizes } from "@/lib/orders/cart-selection";
import { deliveryPin, quoteDelivery, type DeliveryPin } from "@/lib/orders/delivery-quote";
import { formatAddressLine } from "@/lib/address/format";
import { OnlinePaymentError, startOnlinePayment } from "@/lib/orders/online-payment";
import { orderTarget, recordCustomerAudit } from "@/lib/audit/record";
import { createXenditClient, xenditConfig } from "@/lib/payments/xendit";
import { siteUrl } from "@/lib/site/site-url";
import {
  paymentMethods,
  createOrderStore,
  placeOrderAndNotify,
} from "@/lib/orders/orders";

/** The Cart lines, by Size, the Customer chose to check out; absent for the whole Cart. */
const sizeSelection = z.array(z.number().int().positive()).min(1).max(100).optional();

const checkoutInput = z.object({
  fulfillmentMethod: z.literal("delivery"),
  paymentMethod: z.enum(paymentMethods),
  addressId: z.number().int().positive().optional(),
  pin: deliveryPin.optional(),
  sizeIds: sizeSelection,
});

const quoteInput = z.object({ addressId: z.number().int().positive(), pin: deliveryPin, sizeIds: sizeSelection });

export type DeliveryQuoteState =
  | { ok: true; priceInCentavos: number; expiresAt: string }
  | { ok: false; message: string };

/** The live Lalamove fee from the store to the Customer's pin, for checkout to show before placing. */
export async function quoteCheckoutDelivery(input: unknown): Promise<DeliveryQuoteState> {
  const customer = await requireCustomer();
  const parsed = quoteInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Drop the pin on your delivery spot." };
  const result = await liveQuote(customer, parsed.data.addressId, parsed.data.pin, parsed.data.sizeIds);
  return result.ok
    ? { ok: true, priceInCentavos: result.quote.priceInCentavos, expiresAt: result.quote.expiresAt.toISOString() }
    : { ok: false, message: result.message };
}

async function liveQuote(customer: Awaited<ReturnType<typeof requireCustomer>>, addressId: number, pin: DeliveryPin, sizeIds?: number[]) {
  const address = customer.addresses.find((saved) => saved.id === addressId);
  if (!address) return { ok: false as const, reason: "failed" as const, message: "Choose one of your saved Addresses for Delivery." };
  if (!isInDeliveryArea(address)) return { ok: false as const, reason: "failed" as const, message: OUTSIDE_DELIVERY_AREA_MESSAGE };
  const cart = onlySizes(await createCartStore(getDatabase()).get(customer.userId), sizeIds);
  const quantity = cart.lines.reduce((sum, line) => sum + line.quantity, 0);
  return quoteDelivery(pin, formatAddressLine(address), quantity);
}

export type CheckoutAddressState = {
  fieldErrors?: Record<string, string[] | undefined>;
  addressId?: number;
};

const pickedFields = customerAddressSchema.pick({ label: true, street: true, postalCode: true });

/** Adds an Address without making the Customer leave checkout. Country, Region, Province, City and Barangay arrive as PSGC codes. */
export async function addCheckoutAddress(
  _previousState: CheckoutAddressState,
  formData: FormData,
): Promise<CheckoutAddressState> {
  const parsed = pickedFields.safeParse({
    label: formData.get("label"),
    street: formData.get("street"),
    postalCode: formData.get("postalCode"),
  });
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }
  if (formData.get("country") !== DEFAULT_COUNTRY) {
    return { fieldErrors: { address: ["We deliver within the Philippines only."] } };
  }
  const resolved = await resolveAddress({
    regionCode: String(formData.get("regionCode") ?? ""),
    provinceCode: String(formData.get("provinceCode") ?? ""),
    cityCode: String(formData.get("cityCode") ?? ""),
    barangayCode: String(formData.get("barangayCode") ?? ""),
  });
  if (!resolved.ok) {
    return { fieldErrors: { address: [resolved.message] } };
  }
  if (!isInDeliveryArea(resolved.address)) {
    return { fieldErrors: { address: [OUTSIDE_DELIVERY_AREA_MESSAGE] } };
  }

  const customer = await requireCustomer();
  const addressId = await addPickedAddress({ ...parsed.data, ...resolved.address }, {
    userId: customer.userId,
    addressStore: createAddressStore(getDatabase()),
  });
  await recordCustomerAudit(customer, "customer.address_added", "Added an Address at checkout.", { metadata: { addressId } });
  revalidatePath("/checkout");
  return { addressId };
}

export type PlacedOrder = {
  orderId: number;
  /** Pay first: Xendit's secure page for this Order. Absent for Cash on Delivery, or when the page could not be opened yet. */
  invoiceUrl?: string;
};

/**
 * Cash on Delivery places the Order for the shop to confirm. An online method (Xendit) is pay first: the fee and
 * total are fixed now and the Customer goes straight to Xendit's page, with no wait for Staff.
 */
export async function placeOrder(input: unknown): Promise<PlacedOrder> {
  const customer = await requireCustomer();
  // The shop delivers only: a stale page or a hand-made request asking for Pickup is refused with a plain reason.
  if (typeof input === "object" && input !== null && (input as { fulfillmentMethod?: unknown }).fulfillmentMethod === "pickup") {
    throw new Error("Pickup is no longer offered. Choose Delivery.");
  }
  const parsed = checkoutInput.parse(input);
  if (!parsed.addressId) {
    throw new Error("Choose an Address for Delivery.");
  }
  // While Cash on Delivery is switched off, a stale page or a hand-made request asking for it is refused.
  if (parsed.paymentMethod === "cash-on-delivery" && !COD_ENABLED) throw new Error(COD_OFF_MESSAGE);
  // The page can be stale: the shop may have switched this method off since checkout opened.
  if (isPrepaid(parsed.paymentMethod) && !(await fetchPaymentAvailability())[parsed.paymentMethod]) {
    throw new Error(`${PAYMENT_LABELS[parsed.paymentMethod]} can't be used right now. Choose another payment method, or try again shortly.`);
  }
  const xendit = isPrepaid(parsed.paymentMethod) ? xenditConfig() : null;
  const payFirst = xendit !== null;
  // The fee is quoted again here, on the server, so a Customer can never set their own.
  let lalamoveQuoteInCentavos: number | undefined;
  if (parsed.pin) {
    const quoted = await liveQuote(customer, parsed.addressId, parsed.pin, parsed.sizeIds);
    if (quoted.ok) lalamoveQuoteInCentavos = quoted.quote.priceInCentavos;
  }
  const order = await placeOrderAndNotify(customer.userId, customer.email, { ...parsed, lalamoveQuoteInCentavos, payFirst }, {
    orderStore: createOrderStore(getDatabase()),
    mailer: { send: sendOrderPlacedEmail },
  });
  scheduleOrdersChanged();
  // The Order is committed. A slow or failed signal must never delay checkout.
  after(async () => {
    try {
      await sendOrderPlacedSignal();
    } catch (error) {
      console.error("Order-placed signal could not be sent", error);
    }
  });
  revalidatePath("/cart");
  revalidatePath("/profile/orders");
  if (!xendit) return { orderId: order.id };
  // The Order is kept even when Xendit cannot open a page now: the placed page offers Pay now to try again.
  try {
    const { invoiceUrl } = await startOnlinePayment(getDatabase(), createXenditClient(xendit), {
      customerId: customer.userId,
      orderId: order.id,
      customerEmail: customer.email,
      returnUrl: placedOrderUrl(order.id),
    });
    await recordCustomerAudit(customer, "payment.invoice_created", `Opened Xendit's payment page for Order #${order.id}.`, { target: orderTarget(order.id) });
    return { orderId: order.id, invoiceUrl };
  } catch (error) {
    if (!(error instanceof OnlinePaymentError)) console.error("Xendit invoice could not be opened at checkout", error);
    // The Customer never reached Xendit, so they get the total, the deadline and a Pay now link by email.
    after(async () => {
      try {
        await sendPayOnlineEmail(customer.email, order);
      } catch (mailError) {
        console.error("Pay online email could not be sent", mailError);
      }
    });
    return { orderId: order.id };
  }
}

/** Where Xendit sends the Customer back: the receipt once paid, or Pay now to try again. */
function placedOrderUrl(orderId: number) {
  return `${siteUrl()}/checkout/placed/${orderId}`;
}
