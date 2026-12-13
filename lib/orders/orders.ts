import { formatPeso } from "@/lib/catalog/currency";
import { customerCancelMode, PACKING_STARTED } from "./customer-cancellable";
import { CANCEL_REQUEST_FROZEN, CancelRequestError } from "./cancel-requests";
import { after } from "next/server";
import { createStockReservations } from "./stock-reservations";
import { qualifiesForFreeDelivery } from "./free-delivery";
import { loadFreeDeliveryThreshold } from "./free-delivery-threshold";
import { loadPaymentWindowHours } from "./payment-window";
import { PAY_FIRST_NEEDS_QUOTE } from "./pay-first";
import { gatewayShopStock, type ShopStock } from "./stock";
import { gatewayProductImages, productThumbnail, type ProductImageFiles, type ProductImageReference } from "../catalog/product-images";
import { and, asc, desc, eq, inArray, isNull, isNotNull, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { orderCancellations, orderCancelRequests, orderLalamoveBookings, failedDeliveries, addresses, cartLines, customerNotifications, customers, orderCancelledItems, orderDeliveryAddresses, orderLines, orderPaymentProofs, orders, orderXenditInvoices, productImages, products, stockOutbox } from "../db/schema";
import { cancelRequestDeclinedEmail, cancelRequestReceivedEmail } from "../email/cancel-request-emails";
import { courierBooking, deliveryProofLink, type CourierBooking } from "../validators/courier";
import { fileIdField } from "../validators/file-id";
import { staffAttribution } from "../validators/staff";
import { createCartStore } from "./cart";
import { loadCartLineQuantityLimit } from "./cart-limit";
import { onlySizes } from "./cart-selection";
import { codAllowed, COD_OVER_LIMIT_MESSAGE } from "./cod-limit";
import { isInDeliveryArea, OUTSIDE_DELIVERY_AREA_MESSAGE } from "./delivery-area";
import { customerActor, orderTarget, queueAudit } from "../audit/record";

export { paymentMethods, prepaidMethods, MANAGER_AFTER_REJECTIONS, isLockedForManager, isPrepaid, type PaymentMethod } from "./payment-methods";
import { isLockedForManager, isPrepaid, MANAGER_AFTER_REJECTIONS, type PaymentMethod } from "./payment-methods";

export const fulfillmentMethods = ["pickup", "delivery"] as const;

export type FulfillmentMethod = (typeof fulfillmentMethods)[number];
export const orderStatuses = [
  "placed",
  "confirmed",
  "awaiting payment",
  "paid",
  "preparing",
  "dispatched",
  "delivered",
  "ready for pickup",
  "collected",
  "received",
  "cancelled",
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

export class OrderStatusUpdateError extends Error {}

/** A Customer's Cancel after packing started: the window is closed, and the Customer is pointed to "Contact us". */
export class PackingStartedError extends OrderStatusUpdateError {
  constructor() {
    super(PACKING_STARTED);
    this.name = "PackingStartedError";
  }
}

/**
 * The Order moved on since the Customer's page was drawn (a payment landed, often from another tab), so the Cancel they
 * confirmed is not the one the server would now do. Nothing is changed; the page refreshes and shows the right choice.
 */
export class CancelModeChangedError extends OrderStatusUpdateError {
  constructor() {
    super("This order changed since you opened it, so we did not send anything. Here is its latest status.");
    this.name = "CancelModeChangedError";
  }
}

/** The requested status does not follow the Order lifecycle. */
export class OrderTransitionError extends OrderStatusUpdateError {
  constructor(nextStatus: OrderStatus, currentStatus: OrderStatus) {
    super(`\"${nextStatus}\" is not a legal transition from \"${currentStatus}\".`);
    this.name = "OrderTransitionError";
  }
}

export type OrderLine = {
  productName: string;
  /** The Product's first photo today, matched by name since lines are immutable copies; null once the Product is gone or renamed. */
  imageUrl: string | null;
  sizeLabel: string;
  priceInCentavos: number;
  quantity: number;
};

/** The immutable destination retained for a Delivery Order. */
export type DeliveryAddress = {
  label: string;
  street: string;
  barangay: string;
  city: string;
  province: string;
  /** Set when picked from the PSGC lists; older Orders have none. */
  region?: string | null;
  postalCode: string;
  country: string;
};

/** A GCash reference number, and optionally a screenshot, submitted as evidence of payment. */
export type PaymentProof = {
  gcashReferenceNumber: string;
  /** Legacy Vercel Blob pathname, for proofs submitted before file-storage. */
  screenshotPathname: string | null;
  /** Private File id in file-storage, for newer proofs. */
  screenshotFileId: string | null;
  submittedAt: Date;
};

export type Order = {
  id: number;
  fulfillmentMethod: FulfillmentMethod;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
  subtotalInCentavos: number;
  // Pickup Orders never have one; Delivery Orders get theirs once staff quote it.
  deliveryFeeInCentavos: number | null;
  /** The live Lalamove fee shown at checkout, before free delivery; Staff confirm with it. Null when none was quoted. */
  lalamoveQuoteInCentavos?: number | null;
  /** The final total Staff confirmed; empty until then, and never recalculated afterwards. */
  totalInCentavos?: number | null;
  confirmedAt?: Date | null;
  /** Why the Order was cancelled, when it was cancelled before preparing; null otherwise. */
  cancelReason?: string | null;
  /** When an unpaid Online payment Order is cancelled, saved with `confirmedAt`; null before confirmation and on Orders confirmed before it existed. */
  paymentDeadlineAt?: Date | null;
  /** Free delivery as judged when the Order was placed (or, for an older unconfirmed Order, when Staff confirmed it); never recalculated. */
  freeDelivery?: boolean;
  /** The Free delivery threshold in force when judged, in centavos; null before the rule has been judged. */
  freeDeliveryThresholdInCentavos?: number | null;
  packedBy?: { id: string; name: string; at: Date } | null;
  /** When Staff began packing; from then the Customer's cancel request window is closed (owner's decision, 2026-12-07). */
  packingStartedAt?: Date | null;
  /** When the Order was delivered or collected; the Return window runs from it. Null before then and on legacy rows. */
  deliveredAt?: Date | null;
  collectedAt?: Date | null;
  /** When a Manager extended the Return window to 48 hours; null otherwise. */
  refundWindowExtendedAt?: Date | null;
  paidById: string | null;
  paidByName: string | null;
  paidAt: Date | null;
  /** The Xendit payment that paid the Order, for its receipt; null unless Xendit marked it paid. */
  onlinePayment?: { invoiceId: string; channel: string | null; paidAt: Date; amountInCentavos: number } | null;
  /** File id of the Delivery photo; null before delivery, for legacy Orders, or after retention removes it. */
  deliveryPhotoFileId: string | null;
  deliveryPhotoRemovedAt: Date | null;
  /** True once Lalamove reported a proof of delivery for the delivered Order; shown to the Customer when there is no Staff photo. */
  courierProofOfDelivery?: boolean;
  /** The courier's page proving a manual booking was delivered (owner's decision, 2026-12-06). */
  deliveryProofUrl?: string | null;
  /** The cash a Cash on Delivery Order collected, saved by Staff when completing it; null for any other Order or before it is recorded. */
  codCollected?: { amountInCentavos: number; at: Date } | null;
  /** The booking recorded at dispatch of a Delivery Order; null for Pickup and before dispatch. */
  /** What the Customer may see: the courier and the link, when there is one. Rider details stay with Staff and are never part of an Order. */
  courier: { name: "Lalamove" | "Grab"; trackingUrl: string | null; expectedDeliveryAt?: Date | null } | null;
  createdAt: Date;
  lines: OrderLine[];
  deliveryAddress: DeliveryAddress | null;
  // Only ever set for a GCash Order, once the Customer submits it.
  paymentProof: PaymentProof | null;
  /** Why the latest proof was turned down; null while it waits for a check or after a new one arrives. */
  paymentProofRejection?: { reason: string; at: Date } | null;
  /** Proofs rejected so far. */
  paymentProofRejections?: number;
  /** True after the third rejected proof: no more submissions, a Manager decides. */
  paymentUnderManagerReview?: boolean;
  /** Every proof sent, oldest first, with why each rejected one was not accepted. */
  paymentProofHistory?: { reference: string | null; submittedAt: Date; rejection: { reason: string; at: Date } | null }[];
};

export type PlaceOrderInput = {
  fulfillmentMethod: FulfillmentMethod;
  paymentMethod: PaymentMethod;
  /** Required for Delivery and ignored for Pickup. */
  addressId?: number;
  /** Where the Customer dropped the pin; saved with the Delivery Address for the Lalamove booking. */
  pin?: { lat: number; lng: number };
  /** The live Lalamove fee the server quoted for that pin at checkout. Absent when Lalamove could not quote. */
  lalamoveQuoteInCentavos?: number;
  /** Only these Cart lines, by Size, are ordered; the rest stay in the Cart. Absent orders the whole Cart. */
  sizeIds?: number[];
  /**
   * Pay first: an online (Xendit) Order skips Staff confirmation. Its fee and total are fixed at placement,
   * so the Customer goes straight to Xendit. It needs a live Lalamove quote unless delivery is free.
   */
  payFirst?: boolean;
};

/** What Staff saw when they pressed Confirm Order: the storefront checks each figure against its own. */
export type OrderConfirmation = {
  subtotalInCentavos: number;
  /** Null for a Pickup Order; ₱0 is a valid entered fee for Delivery. */
  deliveryFeeInCentavos: number | null;
  totalInCentavos: number;
};

export type AdvanceOrderInput = {
  status: OrderStatus;
  /** Verified and saved with the move to confirmed. */
  confirmation?: OrderConfirmation;
  deliveryFeeInCentavos?: number;
  deliveryPhotoFileId?: string;
  /** The courier's page proving a manual booking was delivered; replaces the photo (owner's decision, 2026-12-06). */
  deliveryProofUrl?: string;
  /** The cash collected on a Cash on Delivery Order, saved with the move to delivered; it must equal the Order total. */
  codCollection?: { amountInCentavos: number; staffId: string; staffName: string };
  courier?: CourierBooking;
  staffId?: string;
  staffName?: string;
  /** Needed to mark paid once 3 proofs have been rejected; a Manager's reason. */
  approvedAnyway?: { reason: string };
  /** Saved with a move to cancelled: the Customer's reason, or the reason Staff gave for rejecting the Order. */
  cancelReason?: string;
  /** Set only when Staff approve a Customer's cancellation request: the request is closed in the same step. */
  cancelRequestId?: string;
};

export type CustomerCancelOutcome =
  | { outcome: "cancelled"; order: Order }
  | { outcome: "requested"; requestId: string; replayed: boolean };

export type OrderStore = {
  place(
    customerId: string,
    input: PlaceOrderInput,
  ): Promise<Order>;
  listForCustomer(customerId: string): Promise<Order[]>;
  advance(
    orderId: number,
    input: AdvanceOrderInput,
  ): Promise<Order>;
  /** Staff add or fix the booking while the Delivery Order is dispatched. The whole booking is replaced; the Customer is not emailed again. */
  updateCourier(orderId: number, courier: CourierBooking): Promise<Order>;
  /**
   * The Customer's Cancel, by phase: To pay cancels the Order at once; To ship opens a request a Manager decides
   * (nothing changes on the Order until then); To receive onward is refused.
   */
  cancelByCustomer(customerId: string, orderId: number, reason: string, expectedMode?: "instant" | "request"): Promise<CustomerCancelOutcome>;
  /** The Customer takes back a waiting request. */
  withdrawCancel(customerId: string, orderId: number): Promise<void>;
  /** A Manager declines a waiting request with a reason; the Order is untouched. */
  declineCancel(orderId: number, requestId: string, reason: string, staff: { staffId: string; staffName: string }): Promise<{ replayed: boolean }>;
  /** Confirms with the final amounts; repeating the same call changes nothing and reports `replayed`. */
  confirm(orderId: number, confirmation: OrderConfirmation): Promise<{ order: Order; replayed: boolean }>;
  cancelItems(orderId: number, lineIds: number[], staff: { staffId: string; staffName: string }, expectedStatus: string): Promise<Order>;
  customerEmailForOrder(orderId: number): Promise<string | undefined>;
  /** One Order with its lines, for work that runs without a Customer session (email retries). */
  getById(orderId: number): Promise<Order | undefined>;
  customerIdForOrder(orderId: number): Promise<string | undefined>;
};

export type OrderMailer = {
  send(recipientEmail: string, order: Order): Promise<void>;
};

/**
 * Places the Order and then notifies the Customer. The Order is already
 * persisted and the Cart already emptied by the time the email is sent, so a
 * failed or slow confirmation email must not be reported as a failed checkout.
 */
export async function placeOrderAndNotify(
  customerId: string,
  recipientEmail: string,
  input: PlaceOrderInput,
  dependencies: { orderStore: OrderStore; mailer: OrderMailer },
): Promise<Order> {
  const order = await dependencies.orderStore.place(customerId, input);
  try {
    await dependencies.mailer.send(recipientEmail, order);
  } catch (error) {
    console.error("Order-placed email could not be sent", error);
  }
  return order;
}

function paymentNeededNotification(order: typeof orders.$inferSelect) {
  return {
    idempotencyKey: `order.payment-needed:${order.id}`, orderId: order.id, customerId: order.customerId,
    type: "order.payment-needed", title: `Payment needed for Order #${order.id}`,
    body: "Pay for your Order through Xendit to send it to the shop.",
    link: `/profile/orders?order=${order.id}`,
  };
}

export function createOrderStore<
  TQueryResult extends PgQueryResultHKT,
  TSchema extends Record<string, unknown>,
>(db: PgDatabase<TQueryResult, TSchema>, files: ProductImageFiles = gatewayProductImages(), stock: ShopStock = gatewayShopStock(),
  defer: (work: () => Promise<void>) => void = work => after(work),
  readThreshold: () => Promise<number | null> = () => loadFreeDeliveryThreshold(),
  readPaymentWindowHours: () => Promise<number> = () => loadPaymentWindowHours(),
): OrderStore {
  const reservations = createStockReservations(db, stock);
  /** The same stock without reads, for use while rows are locked. */
  const unread: ShopStock = { ...stock, left: async () => { throw new Error("not read under lock"); }, read: async () => { throw new Error("not read under lock"); } };
  function deferRelease(id: string | undefined) {
    if (!id) return;
    try { defer(async () => { await reservations.drain(new Date(), id); }); }
    catch (error) { console.error("Stock release remains queued for the scheduled job", error); }
  }
  async function linesForOrder(orderId: number): Promise<OrderLine[]> {
    const lines = await db
      .select({
        productName: orderLines.productName,
        image: sql<ProductImageReference | null>`(select json_build_object('productSlug', ${productImages.productSlug}, 'fileId', ${productImages.fileId}, 'url', ${productImages.url}) from ${productImages} inner join ${products} on ${products.slug} = ${productImages.productSlug} where ${products.name} = ${orderLines.productName} order by ${productImages.position} asc limit 1)`,
        sizeLabel: orderLines.sizeLabel,
        priceInCentavos: orderLines.priceInCentavos,
        quantity: orderLines.quantity,
      })
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId))
      .orderBy(asc(orderLines.id));
    return Promise.all(lines.map(async ({ image, ...line }) => ({ ...line, imageUrl: await productThumbnail(image, files) })));
  }

  async function deliveryAddressForOrder(orderId: number): Promise<DeliveryAddress | null> {
    const [address] = await db
      .select({
        label: orderDeliveryAddresses.label,
        street: orderDeliveryAddresses.street,
        barangay: orderDeliveryAddresses.barangay,
        city: orderDeliveryAddresses.city,
        province: orderDeliveryAddresses.province,
        region: orderDeliveryAddresses.region,
        postalCode: orderDeliveryAddresses.postalCode,
        country: orderDeliveryAddresses.country,
      })
      .from(orderDeliveryAddresses)
      .where(eq(orderDeliveryAddresses.orderId, orderId));
    return address ?? null;
  }

  async function onlinePaymentOf(orderId: number): Promise<Order["onlinePayment"]> {
    const [paid] = await db.select().from(orderXenditInvoices)
      .where(and(eq(orderXenditInvoices.orderId, orderId), inArray(orderXenditInvoices.status, ["PAID", "SETTLED"])))
      .orderBy(desc(orderXenditInvoices.paidAt)).limit(1);
    if (!paid?.paidAt) return null;
    return { invoiceId: paid.id, channel: paid.paymentChannel, paidAt: paid.paidAt, amountInCentavos: paid.paidAmountInCentavos ?? paid.amountInCentavos };
  }

  /** Only a delivered Order's latest booking counts; an older, cancelled booking never proves this delivery. */
  async function hasCourierProof(row: typeof orders.$inferSelect): Promise<boolean> {
    if (row.courier !== "Lalamove" || (row.status !== "delivered" && row.status !== "received")) return false;
    const [booking] = await db.select({ podImageUrl: orderLalamoveBookings.podImageUrl }).from(orderLalamoveBookings)
      .where(eq(orderLalamoveBookings.orderId, row.id)).orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
    return Boolean(booking?.podImageUrl);
  }

  async function toOrder(row: typeof orders.$inferSelect, lines: OrderLine[]): Promise<Order> {
    let paymentProofRejection: Order["paymentProofRejection"] = null;
    if (row.paymentProofRejectedAt) {
      const [latest] = await db.select({ reason: orderPaymentProofs.rejectionReason }).from(orderPaymentProofs)
        .where(and(eq(orderPaymentProofs.orderId, row.id), isNotNull(orderPaymentProofs.rejectedAt))).orderBy(desc(orderPaymentProofs.id)).limit(1);
      paymentProofRejection = { reason: latest?.reason ?? "", at: row.paymentProofRejectedAt };
    }
    let paymentProofHistory: Order["paymentProofHistory"] = [];
    if (row.paymentProofSubmittedAt) {
      const proofs = await db.select().from(orderPaymentProofs).where(eq(orderPaymentProofs.orderId, row.id)).orderBy(asc(orderPaymentProofs.submittedAt), asc(orderPaymentProofs.id));
      paymentProofHistory = proofs.map((proof) => ({
        reference: proof.reference, submittedAt: proof.submittedAt,
        rejection: proof.rejectedAt ? { reason: proof.rejectionReason ?? "", at: proof.rejectedAt } : null,
      }));
    }
    return {
      id: row.id,
      paymentProofHistory,
      paymentProofRejection,
      paymentProofRejections: row.paymentProofRejections,
      paymentUnderManagerReview: isLockedForManager(row.paymentProofRejections) && row.paymentProofRejectedAt !== null,
      fulfillmentMethod: row.fulfillmentMethod as FulfillmentMethod,
      paymentMethod: row.paymentMethod as PaymentMethod,
      status: row.status as OrderStatus,
      subtotalInCentavos: row.subtotalInCentavos,
      deliveryFeeInCentavos: row.deliveryFeeInCentavos,
      lalamoveQuoteInCentavos: row.lalamoveQuoteInCentavos,
      totalInCentavos: row.totalInCentavos,
      confirmedAt: row.confirmedAt,
      cancelReason: row.cancelReason,
      paymentDeadlineAt: row.paymentDeadlineAt,
      freeDelivery: row.freeDelivery,
      freeDeliveryThresholdInCentavos: row.freeDeliveryThresholdInCentavos,
      packedBy: row.packedById && row.packedByName && row.packedAt ? { id: row.packedById, name: row.packedByName, at: row.packedAt } : null,
      packingStartedAt: row.packingStartedAt,
      deliveredAt: row.deliveredAt,
      collectedAt: row.collectedAt,
      refundWindowExtendedAt: row.refundWindowExtendedAt,
      paidById: row.paidById,
      paidByName: row.paidByName,
      paidAt: row.paidAt,
      onlinePayment: row.paidById === "xendit" ? await onlinePaymentOf(row.id) : null,
      deliveryPhotoFileId: row.deliveryPhotoFileId,
      deliveryPhotoRemovedAt: row.deliveryPhotoRemovedAt,
      courierProofOfDelivery: await hasCourierProof(row),
      deliveryProofUrl: row.deliveryProofUrl,
      codCollected: row.codCollectedAmountInCentavos !== null && row.codCollectedAt ? { amountInCentavos: row.codCollectedAmountInCentavos, at: row.codCollectedAt } : null,
      courier: row.courier === null ? null : {
        name: row.courier as "Lalamove" | "Grab", trackingUrl: row.courierTrackingUrl, expectedDeliveryAt: row.expectedDeliveryAt ?? null,
      },
      createdAt: row.createdAt,
      lines,
      deliveryAddress: await deliveryAddressForOrder(row.id),
      paymentProof: row.gcashReferenceNumber === null || row.paymentProofSubmittedAt === null
        ? null
        : {
          gcashReferenceNumber: row.gcashReferenceNumber,
          screenshotPathname: row.paymentProofScreenshotPathname,
          screenshotFileId: row.paymentProofFileId,
          submittedAt: row.paymentProofSubmittedAt,
        },
    };
  }

  async function listForCustomer(customerId: string): Promise<Order[]> {
    const persistedOrders = await db
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId))
      .orderBy(desc(orders.createdAt), desc(orders.id));

    return Promise.all(
      persistedOrders.map(async (order) => toOrder(order, await linesForOrder(order.id))),
    );
  }

  /** Persist intent before IMS writes: cancellation must never release partly deducted stock. */
  async function pack(orderId: number, input: AdvanceOrderInput): Promise<Order> {
    if (input.deliveryFeeInCentavos !== undefined) throw new OrderStatusUpdateError("A Delivery fee can only be set when confirming a Delivery Order.");
    const staff = staffAttribution.parse(input);
    if (input.courier !== undefined || input.deliveryPhotoFileId !== undefined) {
      throw new OrderStatusUpdateError("Packing does not accept courier, Delivery photo or fee changes.");
    }
    await db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!order) throw new OrderStatusUpdateError("Order was not found.");
      if (order.deliveryFeeQuoteRequired) throw new OrderStatusUpdateError("Quote a Delivery fee before continuing this Order.");
      if (!(order.status === "paid" || order.status === "confirmed" && order.paymentMethod === "cash-on-delivery")) {
        throw new OrderStatusUpdateError("Only a paid or confirmed Cash on Delivery Order can be packed.");
      }
      // The packing race (epic-crms#914): a Customer's request that landed after the check outside this lock still wins.
      // Both sides lock the Order row, so either the request sees packing started or packing sees the request.
      await assertNotFrozen(tx, orderId);
      if (!order.packingStartedAt) await tx.update(orders).set({
        packingStartedAt: new Date(),
      }).where(eq(orders.id, orderId));
    });
    const packed = await db.transaction(async tx => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (order.packedAt || !["paid", "confirmed"].includes(order.status)) throw new OrderStatusUpdateError("Order already changed. Refresh before retrying.");
      await createStockReservations(tx, stock).deduct(orderId);
      const [updated] = await tx.update(orders).set({ status: "preparing", packedAt: new Date(), packedById: staff.staffId, packedByName: staff.staffName }).where(eq(orders.id, orderId)).returning();
      // Packing is a Staff action taken in CREOMS, which records it (order.preparing); one event per fact (#841).
      return updated;
    });
    return toOrder(packed, await linesForOrder(orderId));
  }

  /** The Order is frozen while a Customer's cancellation request waits for a person. */
  async function assertNotFrozen(handle: Pick<typeof db, "select">, orderId: number) {
    const [open] = await handle.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
      .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
    if (open) throw new OrderStatusUpdateError(CANCEL_REQUEST_FROZEN);
  }

  async function advance(
    orderId: number,
    input: AdvanceOrderInput,
  ): Promise<Order> {
    if (!input.cancelRequestId) await assertNotFrozen(db, orderId);
    if (input.status === "preparing") return pack(orderId, input);
    const [persistedOrder] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId));
    if (!persistedOrder) throw new OrderStatusUpdateError("Order was not found.");

    if (input.status === "delivered" && persistedOrder.deliveryPhotoFileId !== null) {
      throw new OrderStatusUpdateError("Delivery photo is already set.");
    }
    if (input.status !== "delivered" && (input.deliveryPhotoFileId !== undefined || input.deliveryProofUrl !== undefined)) {
      throw new OrderStatusUpdateError("A Delivery photo or link can only be set when marking an Order delivered.");
    }

    if (input.courier !== undefined && input.status !== "dispatched") {
      throw new OrderStatusUpdateError("Courier details can only be set when dispatching an Order.");
    }

    const permittedNextStatuses: Record<OrderStatus, readonly OrderStatus[]> = {
      placed: ["confirmed", "cancelled"],
      confirmed: isPrepaid(persistedOrder.paymentMethod)
        ? ["awaiting payment", "cancelled"]
        : ["preparing", "cancelled"],
      "awaiting payment": ["paid", "cancelled"],
      paid: ["preparing", "cancelled"],
      // Each method refuses the other's steps; a legacy Pickup Order already dispatched stays completable.
      preparing: persistedOrder.fulfillmentMethod === "pickup" ? ["ready for pickup", "cancelled"] : ["dispatched", "cancelled"],
      dispatched: ["delivered"],
      delivered: [],
      "ready for pickup": persistedOrder.fulfillmentMethod === "pickup" ? ["collected"] : [],
      collected: [],
      received: [],
      cancelled: [],
    };
    const currentStatus = persistedOrder.status as OrderStatus;
    const requote = input.status === "confirmed" && input.deliveryFeeInCentavos !== undefined &&
      persistedOrder.fulfillmentMethod === "delivery" && persistedOrder.deliveryFeeInCentavos === null &&
      ["confirmed", "awaiting payment", "paid", "preparing"].includes(currentStatus);
    if (persistedOrder.deliveryFeeQuoteRequired &&
        !["confirmed", "cancelled"].includes(input.status)) {
      throw new OrderStatusUpdateError("Quote a Delivery fee before continuing this Order.");
    }
    if (input.status === "collected" && persistedOrder.fulfillmentMethod !== "pickup") throw new OrderTransitionError(input.status, currentStatus);
    if (!requote && !permittedNextStatuses[currentStatus].includes(input.status)) {
      throw new OrderTransitionError(input.status, currentStatus);
    }
    if (input.confirmation) {
      if (input.status !== "confirmed") throw new OrderStatusUpdateError("Final amounts can only be saved when confirming an Order.");
      const early = confirmationProblem(persistedOrder, input.confirmation);
      if (early) throw new OrderStatusUpdateError(early);
    }
    if (input.status === "delivered" && (input.deliveryProofUrl === undefined) === (input.deliveryPhotoFileId === undefined)) {
      throw new OrderStatusUpdateError("Give the courier's delivery link to mark this Order delivered.");
    }
    const deliveryPhotoFileId = input.status === "delivered" && input.deliveryPhotoFileId !== undefined ? fileIdField.parse(input.deliveryPhotoFileId) : undefined;
    const deliveryProofUrl = input.status === "delivered" && input.deliveryProofUrl !== undefined ? deliveryProofLink.parse(input.deliveryProofUrl) : undefined;
    const codCollection = input.codCollection;
    if (codCollection) {
      if (input.status !== "delivered" || persistedOrder.paymentMethod !== "cash-on-delivery") {
        throw new OrderStatusUpdateError("Cash collected can only be recorded when a Cash on Delivery Order is delivered.");
      }
      const total = persistedOrder.totalInCentavos ?? persistedOrder.subtotalInCentavos + (persistedOrder.deliveryFeeInCentavos ?? 0);
      if (codCollection.amountInCentavos !== total) {
        throw new OrderStatusUpdateError("The collected amount must equal the Order total. Refresh the Order before trying again.");
      }
    }
    if (
      input.deliveryFeeInCentavos !== undefined
      && (input.status !== "confirmed" || persistedOrder.fulfillmentMethod !== "delivery")
    ) {
      throw new OrderStatusUpdateError("A Delivery fee can only be set when confirming a Delivery Order.");
    }
    if (
      input.status === "confirmed"
      && persistedOrder.fulfillmentMethod === "delivery"
      && input.deliveryFeeInCentavos === undefined
    ) {
      throw new OrderStatusUpdateError("A confirmed Delivery Order must include its Delivery fee.");
    }

    // Delivery needs a booking; Pickup is unaffected and keeps none.
    let courier: CourierBooking | undefined;
    if (input.status === "dispatched" && persistedOrder.fulfillmentMethod === "delivery") {
      const parsed = courierBooking.safeParse(input.courier);
      if (!parsed.success) throw new OrderStatusUpdateError(input.courier === undefined ? "Dispatching a Delivery Order needs the courier and an https tracking link." : parsed.error.issues[0].message);
      courier = parsed.data;
    } else if (input.courier !== undefined) {
      throw new OrderStatusUpdateError("A Pickup Order has no courier.");
    }

    const staff = input.status === "paid" ? staffAttribution.parse(input) : null;
    if (input.status === "paid") {
      const rejections = persistedOrder.paymentProofRejections;
      if (rejections >= MANAGER_AFTER_REJECTIONS) {
        if (!input.approvedAnyway?.reason.trim()) throw new OrderStatusUpdateError("After 3 rejected proofs a Manager must approve this payment anyway, with a reason.");
      } else if (persistedOrder.paymentProofRejectedAt) {
        throw new OrderStatusUpdateError("This proof was rejected. Wait for the Customer to send another.");
      }
    }
    // An unconfirmed Delivery Order placed before free delivery shipped has no saved rule: judge it now, once, on the final amounts.
    // Orders confirmed earlier are never touched, and an unreadable threshold leaves the rule unjudged.
    const judgeNow = input.confirmation !== undefined && persistedOrder.fulfillmentMethod === "delivery"
      && persistedOrder.freeDeliveryThresholdInCentavos === null && !persistedOrder.confirmedAt;
    const judgedThreshold = judgeNow ? await readThreshold().catch(() => null) : null;
    // The payment window is read once, here, and saved with the confirmation time in the same write below.
    const confirming = input.confirmation !== undefined && !persistedOrder.confirmedAt;
    const confirmedAt = confirming ? new Date() : persistedOrder.confirmedAt;
    const paymentDeadlineAt = confirming && confirmedAt && isPrepaid(persistedOrder.paymentMethod)
      ? new Date(confirmedAt.getTime() + (await readPaymentWindowHours()) * 3_600_000) : null;
    let releaseId: string | undefined;
    const updatedOrder = await db.transaction(async (transaction) => {
      // Serialize delivery with failed-attempt decisions and refuse disposed goods.
      await transaction.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).for("update");
      if (input.cancelRequestId) {
        if (input.status !== "cancelled") throw new OrderStatusUpdateError("A cancellation request can only close with a cancellation.");
        const [waiting] = await transaction.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
          .where(and(eq(orderCancelRequests.id, input.cancelRequestId), eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting"))).for("update");
        if (!waiting) throw new CancelRequestError("This cancellation request was already decided or withdrawn. Refresh the Order.");
      } else await assertNotFrozen(transaction, orderId);
      const [cancellation] = await transaction.select().from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      if (cancellation?.status === "settling") throw new OrderStatusUpdateError("Cancellation settlement has started. Refresh the Order.");
      if (input.status === "delivered") {
        const failed = await transaction.select().from(failedDeliveries).where(eq(failedDeliveries.orderId, orderId));
        if (failed.some(attempt => attempt.disposition || !attempt.rebookedAt)) throw new OrderStatusUpdateError("Handle the failed delivery before marking this Order delivered.");
        // A rider booked through the app is marked delivered by Lalamove itself, with its proof, and Staff may also mark it
        // by hand with the courier's delivery link (owner's decision, 2026-12-08); whichever comes first wins.
      }
      const [updatedOrder] = await transaction
        .update(orders)
        .set({
          status: requote ? currentStatus : input.status,
          ...(staff ? { paidById: staff.staffId, paidByName: staff.staffName, paidAt: new Date() } : {}),
          ...(courier ? {
            courier: courier.name, courierTrackingUrl: courier.trackingUrl,
            riderName: courier.riderName || null, riderPlate: courier.riderPlate || null, riderPhone: courier.riderPhone || null,
            expectedDeliveryAt: courier.expectedDeliveryAt ? new Date(courier.expectedDeliveryAt) : null,
          } : {}),
          ...(input.status === "delivered" ? { deliveredAt: new Date(), deliveryPhotoFileId, deliveryProofUrl } : {}),
          ...(codCollection ? {
            codCollectedAmountInCentavos: codCollection.amountInCentavos, codCollectedAt: new Date(),
            codCollectedById: codCollection.staffId, codCollectedByName: codCollection.staffName,
          } : {}),
          ...(input.status === "collected" ? { collectedAt: new Date() } : {}),
          ...(input.status === "cancelled" && input.cancelReason ? { cancelReason: input.cancelReason } : {}),
          ...(input.deliveryFeeInCentavos === undefined
            ? {}
            : { deliveryFeeInCentavos: input.deliveryFeeInCentavos }),
          ...(input.confirmation ? {
            totalInCentavos: input.confirmation.totalInCentavos,
            confirmedAt: confirmedAt ?? new Date(),
            ...(paymentDeadlineAt ? { paymentDeadlineAt } : {}),
            ...(judgedThreshold === null ? {} : {
              freeDelivery: qualifiesForFreeDelivery(input.confirmation.subtotalInCentavos, judgedThreshold),
              freeDeliveryThresholdInCentavos: judgedThreshold,
            }),
          } : {}),
        })
        // Keep a concurrent update from overwriting a status that was just advanced.
        .where(and(
          eq(orders.id, orderId), eq(orders.status, currentStatus),
          ...(input.status === "cancelled" ? [or(isNull(orders.packingStartedAt), isNotNull(orders.packedAt))] : []),
          eq(orders.subtotalInCentavos, persistedOrder.subtotalInCentavos),
          ...(requote ? [isNull(orders.deliveryFeeInCentavos)] : []),
          ...(input.status === "delivered" ? [isNull(orders.deliveryPhotoFileId)] : []),
        ))
        .returning();
      if (!updatedOrder) throw new OrderStatusUpdateError("Order status or Delivery photo changed before it could be advanced. Refresh before retrying.");

      if (input.cancelRequestId) {
        const decider = staffAttribution.parse(input);
        await transaction.update(orderCancelRequests).set({ status: "approved", decidedById: decider.staffId, decidedByName: decider.staffName, decidedAt: new Date() })
          .where(eq(orderCancelRequests.id, input.cancelRequestId));
      }
      if (input.status === "cancelled") {
        const attribution = input.staffId !== undefined || input.staffName !== undefined ? staffAttribution.parse(input) : null;
        releaseId = await createStockReservations(transaction, stock).releaseItems(orderId, undefined,
          attribution ? { type: "staff", id: attribution.staffId, display_name: attribution.staffName } : undefined);
      }
      if (input.status === "delivered") {
        await transaction.insert(customerNotifications).values({
          idempotencyKey: `order.delivered:${updatedOrder.id}`,
          orderId: updatedOrder.id,
          customerId: updatedOrder.customerId,
          type: "order.delivered",
          title: `Your Order #${updatedOrder.id} was delivered`,
          body: "Your Order was delivered. Your Refund window is 24 hours from delivery to request a refund. Marking the Order received closes the window early.",
          link: `/profile/orders?order=${updatedOrder.id}`,
        });
      }
      if (input.status === "collected") {
        await transaction.insert(customerNotifications).values({
          idempotencyKey: `order.collected:${updatedOrder.id}`,
          orderId: updatedOrder.id,
          customerId: updatedOrder.customerId,
          type: "order.collected",
          title: `Your Order #${updatedOrder.id} was picked up`,
          body: "Your Order was picked up. Your Refund window is 24 hours from pickup to request a refund. Marking the Order received closes the window early.",
          link: `/profile/orders?order=${updatedOrder.id}`,
        });
      }
      const content = input.status === "confirmed" && updatedOrder.fulfillmentMethod === "delivery"
        ? { type: "order.delivery-fee", title: `Delivery fee quoted for Order #${orderId}`, body: `Your Delivery fee is ${formatPeso(updatedOrder.deliveryFeeInCentavos ?? 0)}. View your confirmed Order.` }
        : input.status === "ready for pickup"
          ? { type: "order.ready-for-pickup", title: `Order #${orderId} is ready for pickup`, body: "Your Order is ready for pickup. View your Order for details." }
        : input.status === "dispatched"
          ? { type: "order.dispatched", title: `Order #${orderId} dispatched`, body: "Your Order has been dispatched. View your Order for details." }
          : input.status === "cancelled"
            ? { type: "order.cancelled", title: `Order #${orderId} cancelled`, body: "Your Order has been cancelled. View your Order for details." }
            : null;
      if (content) await transaction.insert(customerNotifications).values({
        ...content, idempotencyKey: `${content.type}:${orderId}`, orderId,
        customerId: updatedOrder.customerId, link: `/profile/orders?order=${orderId}`,
      }).onConflictDoNothing();
      if (input.status === "confirmed" && updatedOrder.status === "confirmed" && isPrepaid(updatedOrder.paymentMethod)) {
        await transaction.insert(customerNotifications).values(paymentNeededNotification(updatedOrder)).onConflictDoNothing();
      }
      return updatedOrder;
    });

    deferRelease(releaseId);
    return toOrder(updatedOrder, await linesForOrder(updatedOrder.id));
  }

  async function updateCourier(orderId: number, input: CourierBooking): Promise<Order> {
    const booking = courierBooking.safeParse(input);
    if (!booking.success) throw new OrderStatusUpdateError(booking.error.issues[0].message);
    const courier = booking.data;
    const updated = await db.transaction(async (transaction) => {
      const [current] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!current) throw new OrderStatusUpdateError("Order was not found.");
      if (current.fulfillmentMethod !== "delivery") throw new OrderStatusUpdateError("A Pickup Order has no courier.");
      if (current.status !== "dispatched") throw new OrderStatusUpdateError("The booking can only be changed while the Order is dispatched. Refresh the Order.");
      const [row] = await transaction.update(orders).set({
        courier: courier.name, courierTrackingUrl: courier.trackingUrl ?? null,
        riderName: courier.riderName || null, riderPlate: courier.riderPlate || null, riderPhone: courier.riderPhone || null,
        // An edit that does not name a time keeps the one set at dispatch.
        ...(courier.expectedDeliveryAt ? { expectedDeliveryAt: new Date(courier.expectedDeliveryAt) } : {}),
      }).where(and(eq(orders.id, orderId), eq(orders.status, "dispatched"))).returning();
      if (!row) throw new OrderStatusUpdateError("Order status changed before the booking could be saved. Refresh the Order.");
      return row;
    });
    return toOrder(updated, await linesForOrder(updated.id));
  }

  /** Why these amounts cannot be saved, or undefined when each matches the storefront's own figures. */
  function confirmationProblem(row: typeof orders.$inferSelect, c: OrderConfirmation): string | undefined {
    const fee = c.deliveryFeeInCentavos;
    if (row.fulfillmentMethod === "pickup" && fee !== null) return "A Pickup Order has no Delivery fee.";
    if (row.fulfillmentMethod === "delivery" && fee === null) return "A confirmed Delivery Order must include its Delivery fee.";
    if (c.subtotalInCentavos !== row.subtotalInCentavos) return "The subtotal does not match this Order's subtotal. Refresh the Order before confirming.";
    if (c.totalInCentavos !== c.subtotalInCentavos + (fee ?? 0)) {
      return "The total does not match subtotal plus Delivery fee. Refresh the Order before confirming.";
    }
    return undefined;
  }

  async function confirm(orderId: number, c: OrderConfirmation): Promise<{ order: Order; replayed: boolean }> {
    const replay = async () => {
      const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
      if (!row) throw new OrderStatusUpdateError("Order was not found.");
      if (!row.confirmedAt || row.deliveryFeeQuoteRequired) return null;
      const same = row.subtotalInCentavos === c.subtotalInCentavos
        && row.deliveryFeeInCentavos === c.deliveryFeeInCentavos && row.totalInCentavos === c.totalInCentavos;
      if (!same) throw new OrderStatusUpdateError("This Order was already confirmed with different amounts. Refresh the Order.");
      return { order: await toOrder(row, await linesForOrder(row.id)), replayed: true };
    };
    const already = await replay();
    if (already) return already;
    try {
      const order = await advance(orderId, {
        status: "confirmed", confirmation: c,
        ...(c.deliveryFeeInCentavos === null ? {} : { deliveryFeeInCentavos: c.deliveryFeeInCentavos }),
      });
      return { order, replayed: false };
    } catch (error) {
      // A concurrent identical confirm that won the race is the same request repeated.
      if (error instanceof OrderStatusUpdateError) { const raced = await replay().catch(() => null); if (raced) return raced; }
      throw error;
    }
  }

  /** Cancel whole line items atomically; the Delivery fee stays as quoted. */
  async function cancelItems(orderId: number, lineIds: number[], staff: { staffId: string; staffName: string }, expectedStatus: string): Promise<Order> {
    if (!lineIds.length || new Set(lineIds).size !== lineIds.length ||
        lineIds.some(id => !Number.isSafeInteger(id) || id < 1)) {
      throw new OrderStatusUpdateError("Choose this Order's whole line items to cancel.");
    }
    const actor = staffAttribution.parse(staff);
    await assertNotFrozen(db, orderId);
    let releaseId: string | undefined;
    const changed = await db.transaction(async transaction => {
      const [order] = await transaction.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!order) throw new OrderStatusUpdateError("Order was not found.");
      if (order.packingStartedAt && !order.packedAt) throw new OrderStatusUpdateError("Packing has started. Items can no longer be cancelled.");
      if (order.status !== expectedStatus) throw new OrderStatusUpdateError("Order already changed; refresh it before trying again.");
      if (!["placed", "confirmed", "awaiting payment", "paid", "preparing"].includes(order.status)) {
        throw new OrderStatusUpdateError("Items can no longer be cancelled on this Order.");
      }
      const lines = await transaction.select().from(orderLines).where(eq(orderLines.orderId, orderId));
      const cancelled = lines.filter(line => lineIds.includes(line.id));
      if (cancelled.length !== lineIds.length) throw new OrderStatusUpdateError("Those items already changed. Refresh the Order.");
      if (cancelled.length === lines.length) throw new OrderStatusUpdateError("Use Cancel Order to cancel every item.");
      const remaining = lines.filter(line => !lineIds.includes(line.id));
      const subtotal = remaining.reduce((sum, line) => sum + line.priceInCentavos * line.quantity, 0);
      // Preserve the cancelled snapshots and actor-independent facts for future reads/auditing.
      await transaction.insert(orderCancelledItems).values(cancelled.map(line => ({
        orderId, orderLineId: line.id, productName: line.productName, sizeLabel: line.sizeLabel,
        priceInCentavos: line.priceInCentavos, quantity: line.quantity,
        staffId: actor.staffId, staffName: actor.staffName,
      })));
      releaseId = await createStockReservations(transaction, stock).releaseItems(orderId, lineIds, { type: "staff", id: actor.staffId, display_name: actor.staffName });
      await transaction.delete(orderLines).where(and(eq(orderLines.orderId, orderId), inArray(orderLines.id, lineIds)));
      const [updated] = await transaction.update(orders).set({ subtotalInCentavos: subtotal })
        .where(eq(orders.id, orderId)).returning();
      await transaction.insert(customerNotifications).values({
        idempotencyKey: `order.items-cancelled:${orderId}:${[...lineIds].sort((a,b) => a-b).join("-")}`,
        orderId, customerId: order.customerId, type: "order.items-cancelled",
        title: `Items cancelled on Order #${orderId}`,
        body: updated.fulfillmentMethod === "delivery" && updated.deliveryFeeInCentavos === null
          ? "Items were cancelled. A new Delivery fee quote is needed before your Order is confirmed."
          : "Items were cancelled. View your updated Order.",
        link: `/profile/orders?order=${orderId}`,
      });
      return updated;
    });
    deferRelease(releaseId);
    return toOrder(changed, await linesForOrder(orderId));
  }

  /** The Customer's Cancel. The phase is judged on the locked row, so a payment that lands first turns it into a request. */
  async function cancelByCustomer(customerId: string, orderId: number, reason: string, expectedMode?: "instant" | "request"): Promise<CustomerCancelOutcome> {
    const text = reason.trim();
    if (!text) throw new Error("Tell us why you are cancelling.");
    let releaseId: string | undefined;
    let cancelledRow: typeof orders.$inferSelect | undefined;
    const outcome = await db.transaction(async (tx): Promise<{ outcome: "cancelled" } | Extract<CustomerCancelOutcome, { outcome: "requested" }>> => {
      const [order] = await tx.select({ id: orders.id, status: orders.status, paymentMethod: orders.paymentMethod, packingStartedAt: orders.packingStartedAt, customerName: customers.fullName, customerEmail: customers.email }).from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId))
        .where(and(eq(orders.id, orderId), eq(orders.customerId, customerId))).for("update", { of: orders });
      if (!order) throw new Error("Order was not found.");
      const mode = customerCancelMode({ status: order.status as OrderStatus, paymentMethod: order.paymentMethod as PaymentMethod, packingStartedAt: order.packingStartedAt });
      if (!mode) throw new OrderTransitionError("cancelled", order.status as OrderStatus);
      // Packing has started (owner's decision, 2026-12-07): no new request. A request already waiting is answered as a replay.
      if (mode === "contact") {
        const [open] = await tx.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
          .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
        if (open) return { outcome: "requested", requestId: open.id, replayed: true };
        throw new PackingStartedError();
      }
      const [cancellation] = await tx.select({ id: orderCancellations.id }).from(orderCancellations).where(eq(orderCancellations.orderId, orderId));
      if (cancellation) throw new OrderTransitionError("cancelled", order.status as OrderStatus);
      // A waiting request is answered as a replay before the mode check: the stale tab is told it is already asked.
      if (mode === "request") {
        const [waiting] = await tx.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
          .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
        if (waiting) return { outcome: "requested", requestId: waiting.id, replayed: true };
      }
      // The Customer confirmed one kind of Cancel; a different one is never done in its place.
      if (expectedMode && mode !== expectedMode) throw new CancelModeChangedError();
      const actor = customerActor({ id: customerId, fullName: order.customerName });

      if (mode === "instant") {
        // To pay: no money has moved, so nobody needs to approve. A waiting request from before this rule closes with it.
        const [updated] = await tx.update(orders).set({ status: "cancelled", cancelReason: text })
          .where(and(eq(orders.id, orderId), eq(orders.status, order.status))).returning();
        if (!updated) throw new OrderStatusUpdateError("Order status changed before it could be cancelled. Refresh before retrying.");
        await tx.update(orderCancelRequests).set({ status: "approved", decidedById: customerId, decidedByName: order.customerName, decidedAt: new Date() })
          .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
        releaseId = await createStockReservations(tx, stock).releaseItems(orderId, undefined, actor);
        await queueAudit(tx as never, { action: "order.cancelled", outcome: "success", actor, target: orderTarget(orderId),
          description: `${order.customerName} cancelled Order #${orderId} before paying: ${text}`, idempotency_key: `order.cancelled:${orderId}:customer` });
        await tx.insert(customerNotifications).values({ idempotencyKey: `order.cancelled:${orderId}`, orderId, customerId, type: "order.cancelled",
          title: `Order #${orderId} was cancelled`, body: "You cancelled this Order before paying. Nothing was charged.",
          link: `/profile/orders?order=${orderId}` }).onConflictDoNothing();
        cancelledRow = updated;
        return { outcome: "cancelled" };
      }

      // To ship: money or packing may be involved, so a Manager decides. The Order is frozen until then.
      const [open] = await tx.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
        .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting")));
      if (open) return { outcome: "requested", requestId: open.id, replayed: true };
      const requestId = crypto.randomUUID();
      await tx.insert(orderCancelRequests).values({ id: requestId, orderId, reason: text, requestedById: customerId, requestedByName: order.customerName });
      await queueAudit(tx as never, { action: "order.cancel_requested", outcome: "success", actor, target: orderTarget(orderId),
        description: `${order.customerName} asked to cancel Order #${orderId}.`, idempotency_key: `cancel-request:${requestId}:requested` });
      await tx.insert(customerNotifications).values({ idempotencyKey: `order.cancel-requested:${requestId}`, orderId, customerId, type: "order.cancel-requested",
        title: `Cancellation requested for Order #${orderId}`, body: "We received your request. A manager will review it and email you the decision. Your Order stays as it is until then.",
        link: `/profile/orders?order=${orderId}` }).onConflictDoNothing();
      // Cancel request received (epic-crms#914): one email per request, sent from the outbox after the commit.
      await tx.insert(stockOutbox).values({ key: `cancel-request:${requestId}:received-email`, kind: "email",
        payload: cancelRequestReceivedEmail(order.customerEmail, orderId) }).onConflictDoNothing();
      return { outcome: "requested", requestId, replayed: false };
    });
    deferRelease(releaseId);
    if (outcome.outcome === "cancelled" && cancelledRow) return { outcome: "cancelled", order: await toOrder(cancelledRow, await linesForOrder(orderId)) };
    if (outcome.outcome === "cancelled") throw new OrderStatusUpdateError("Order could not be cancelled. Refresh before retrying.");
    return outcome;
  }

  async function withdrawCancel(customerId: string, orderId: number): Promise<void> {
    await db.transaction(async tx => {
      const [order] = await tx.select({ id: orders.id }).from(orders).where(and(eq(orders.id, orderId), eq(orders.customerId, customerId))).for("update");
      if (!order) throw new Error("Order was not found.");
      const [open] = await tx.select({ id: orderCancelRequests.id }).from(orderCancelRequests)
        .where(and(eq(orderCancelRequests.orderId, orderId), eq(orderCancelRequests.status, "waiting"))).for("update");
      if (!open) throw new CancelRequestError("There is no waiting cancellation request on this Order.");
      await tx.update(orderCancelRequests).set({ status: "withdrawn", decidedAt: new Date() }).where(eq(orderCancelRequests.id, open.id));
      const [customer] = await tx.select({ fullName: customers.fullName }).from(customers).where(eq(customers.id, customerId));
      await queueAudit(tx as never, { action: "order.cancel_request_withdrawn", outcome: "success",
        actor: customerActor({ id: customerId, fullName: customer?.fullName }), target: orderTarget(orderId),
        description: `${customer?.fullName ?? "The Customer"} withdrew their request to cancel Order #${orderId}.`,
        idempotency_key: `cancel-request:${open.id}:withdrawn` });
    });
  }

  async function declineCancel(orderId: number, requestId: string, reason: string, staff: { staffId: string; staffName: string }): Promise<{ replayed: boolean }> {
    const actor = staffAttribution.parse(staff);
    const text = reason.trim();
    if (!text) throw new CancelRequestError("Enter a reason for declining the cancellation request.");
    return db.transaction(async tx => {
      const [order] = await tx.select({ id: orders.id, customerId: orders.customerId, customerEmail: customers.email }).from(orders)
        .innerJoin(customers, eq(customers.id, orders.customerId)).where(eq(orders.id, orderId)).for("update", { of: orders });
      const [request] = await tx.select().from(orderCancelRequests).where(and(eq(orderCancelRequests.id, requestId), eq(orderCancelRequests.orderId, orderId))).for("update");
      if (!order || !request) throw new CancelRequestError("Cancellation request was not found.");
      if (request.status === "declined") return { replayed: true };
      if (request.status !== "waiting") throw new CancelRequestError("This cancellation request was already decided or withdrawn. Refresh the Order.");
      await tx.update(orderCancelRequests).set({ status: "declined", declineReason: text, decidedById: actor.staffId, decidedByName: actor.staffName, decidedAt: new Date() })
        .where(eq(orderCancelRequests.id, requestId));
      await tx.insert(customerNotifications).values({ idempotencyKey: `order.cancel-declined:${requestId}`, orderId, customerId: order.customerId, type: "order.cancel-declined",
        title: `Order #${orderId} was not cancelled`, body: `${actor.staffName} declined your cancellation request: ${text}. Your Order carries on.`,
        link: `/profile/orders?order=${orderId}` }).onConflictDoNothing();
      // Cancel request declined, with the reason (epic-crms#914); it names no one, as the after-dispatch decision email does.
      await tx.insert(stockOutbox).values({ key: `cancel-request:${requestId}:declined-email`, kind: "email",
        payload: cancelRequestDeclinedEmail(order.customerEmail, orderId, text) }).onConflictDoNothing();
      return { replayed: false };
    });
  }

  async function customerEmailForOrder(orderId: number): Promise<string | undefined> {
    const [customer] = await db
      .select({ email: customers.email })
      .from(orders)
      .innerJoin(customers, eq(orders.customerId, customers.id))
      .where(eq(orders.id, orderId));
    return customer?.email;
  }

  async function getById(orderId: number): Promise<Order | undefined> {
    const [row] = await db.select().from(orders).where(eq(orders.id, orderId));
    return row ? toOrder(row, await linesForOrder(row.id)) : undefined;
  }

  async function customerIdForOrder(orderId: number): Promise<string | undefined> {
    const [order] = await db.select({ customerId: orders.customerId }).from(orders).where(eq(orders.id, orderId));
    return order?.customerId;
  }

  async function place(
    customerId: string,
    input: PlaceOrderInput,
  ): Promise<Order> {
    // Read stock before any lock is taken, so a slow IMS never holds Customer or Cart rows. The reserve below stays authoritative.
    // The Cart limit is read here, outside the transaction below: a failed read inside it would abort it.
    const quantityLimit = await loadCartLineQuantityLimit(db);
    const checked = onlySizes(await createCartStore(db, files, stock, quantityLimit).get(customerId), input.sizeIds);
    const blocked = checked.lines.find((line) => !line.available);
    if (blocked) {
      // Say which item and why, so the Customer knows what to change.
      throw new Error(blocked.blockedByStock || blocked.blockedByLimit
        ? `${blocked.productName} (${blocked.sizeLabel}): ${blocked.blockedReason}` : "This Size is unavailable.");
    }
    // Read outside the transaction: a failed read there would abort it. Null means the rule is judged at confirmation instead.
    const threshold = input.fulfillmentMethod === "delivery" ? await readThreshold().catch(() => null) : null;
    const payFirst = input.payFirst === true && input.fulfillmentMethod === "delivery" && isPrepaid(input.paymentMethod);
    const paymentWindowHours = payFirst ? await readPaymentWindowHours() : 0;
    const attemptId = await reservations.begin(customerId, checked);
    try {
    return await db.transaction(async (transaction) => {
      // Serialize checkouts of the same Cart before reading its current contents.
      await transaction.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).for("update");
      await transaction.select({ id: cartLines.id }).from(cartLines).where(eq(cartLines.customerId, customerId)).for("update");
      const transactionalCart = createCartStore(transaction, files, unread, quantityLimit);
      const cart = onlySizes(await transactionalCart.get(customerId), input.sizeIds);
      if (cart.lines.length === 0) {
        throw new Error("Your Cart is empty.");
      }
      // The Cart may have changed since the check above; the limit holds on what is placed.
      const overLimit = cart.lines.find((line) => line.blockedByLimit);
      if (overLimit) throw new Error(`${overLimit.productName} (${overLimit.sizeLabel}): ${overLimit.blockedReason}`);
      let deliveryAddress: DeliveryAddress | null = null;
      if (input.fulfillmentMethod === "delivery") {
        if (!input.addressId) {
          throw new Error("Choose an Address for Delivery.");
        }
        const [chosenAddress] = await transaction
          .select({
            label: addresses.label,
            street: addresses.street,
            barangay: addresses.barangay,
            city: addresses.city,
            province: addresses.province,
            region: addresses.region,
            postalCode: addresses.postalCode,
            country: addresses.country,
          })
          .from(addresses)
          .where(and(eq(addresses.id, input.addressId), eq(addresses.customerId, customerId)));
        if (!chosenAddress) {
          throw new Error("Choose one of your saved Addresses for Delivery.");
        }
        if (!isInDeliveryArea(chosenAddress)) throw new Error(OUTSIDE_DELIVERY_AREA_MESSAGE);
        deliveryAddress = chosenAddress;
      }

      // Cash on Delivery is judged on the items, without the delivery fee.
      if (input.paymentMethod === "cash-on-delivery" && !codAllowed(cart.subtotalInCentavos)) {
        throw new Error(COD_OVER_LIMIT_MESSAGE);
      }

      // Free delivery is judged once, on the subtotal, and saved with the threshold.
      const freeDelivery = threshold !== null && qualifiesForFreeDelivery(cart.subtotalInCentavos, threshold);
      if (payFirst && !freeDelivery && input.lalamoveQuoteInCentavos === undefined) throw new Error(PAY_FIRST_NEEDS_QUOTE);

      await createStockReservations(transaction, stock).reserve(attemptId, cart);
      const [placed] = await transaction
        .insert(orders)
        .values({
          customerId,
          fulfillmentMethod: input.fulfillmentMethod,
          paymentMethod: input.paymentMethod,
          // A Delivery Order waits for a Delivery fee, whatever its subtotal.
          status: input.fulfillmentMethod === "delivery" ? "placed" : "confirmed",
          subtotalInCentavos: cart.subtotalInCentavos,
          deliveryFeeInCentavos: null,
          ...(input.fulfillmentMethod === "delivery" && input.lalamoveQuoteInCentavos !== undefined
            ? { lalamoveQuoteInCentavos: input.lalamoveQuoteInCentavos, lalamoveQuotedAt: new Date() } : {}),
          freeDelivery,
          freeDeliveryThresholdInCentavos: threshold,
        })
        .returning();
      // Pay first: the final amounts are fixed now, exactly as Staff confirmation would fix them, and the payment window
      // starts.
      let order = placed;
      if (payFirst) {
        const now = new Date();
        const fee = freeDelivery ? 0 : input.lalamoveQuoteInCentavos ?? 0;
        [order] = await transaction.update(orders).set({
          status: "confirmed",
          deliveryFeeInCentavos: fee,
          totalInCentavos: placed.subtotalInCentavos + fee,
          confirmedAt: now,
          paymentDeadlineAt: new Date(now.getTime() + paymentWindowHours * 3_600_000),
        }).where(eq(orders.id, placed.id)).returning();
      }

      const insertedLines = await transaction.insert(orderLines).values(cart.lines.map((line) => ({
        orderId: order.id,
        productName: line.productName,
        sizeLabel: line.sizeLabel,
        priceInCentavos: line.priceInCentavos,
        quantity: line.quantity,
      }))).returning({ id: orderLines.id });
      await createStockReservations(transaction, stock).commit(attemptId, order.id, insertedLines.map(line => line.id));
      if (deliveryAddress) {
        await transaction.insert(orderDeliveryAddresses).values({
          orderId: order.id, ...deliveryAddress,
          ...(input.pin ? { latitude: input.pin.lat, longitude: input.pin.lng } : {}),
        });
      }
      // Only submitted lines are consumed; additions in another tab remain in the Cart.
      await transaction.delete(cartLines).where(inArray(cartLines.id, cart.lines.map(line => line.id)));
      if (order.status === "confirmed" && isPrepaid(order.paymentMethod)) {
        await transaction.insert(customerNotifications).values(paymentNeededNotification(order));
      }

      // Built from the Cart lines already in hand, not re-queried: `linesForOrder`
      // is bound to the outer `db`, and querying it from inside this still-open
      // transaction (PGlite has a single underlying connection) would deadlock.
      return {
        id: order.id,
        fulfillmentMethod: order.fulfillmentMethod as FulfillmentMethod,
        paymentMethod: order.paymentMethod as PaymentMethod,
        status: order.status as OrderStatus,
        subtotalInCentavos: order.subtotalInCentavos,
        deliveryFeeInCentavos: order.deliveryFeeInCentavos,
        lalamoveQuoteInCentavos: order.lalamoveQuoteInCentavos,
        totalInCentavos: order.totalInCentavos,
        confirmedAt: order.confirmedAt,
        paymentDeadlineAt: order.paymentDeadlineAt,
        freeDelivery: order.freeDelivery,
        freeDeliveryThresholdInCentavos: order.freeDeliveryThresholdInCentavos,
        createdAt: order.createdAt,
        deliveryAddress,
        paymentProof: null,
        paidById: null,
        paidByName: null,
        paidAt: null,
        deliveryPhotoFileId: null,
        deliveryPhotoRemovedAt: null,
        courier: null,
        lines: cart.lines.map(({ productName, imageUrl, sizeLabel, priceInCentavos, quantity }) => ({
          productName,
          imageUrl,
          sizeLabel,
          priceInCentavos,
          quantity,
        })),
      };
    });
    } catch (error) {
      await reservations.abandon(attemptId);
      await reservations.drain(new Date(), attemptId);
      throw error;
    }
  }

  return { place, listForCustomer, advance, updateCourier, confirm, cancelByCustomer, withdrawCancel, declineCancel, cancelItems, customerEmailForOrder, getById, customerIdForOrder };
}
