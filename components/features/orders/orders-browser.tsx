"use client";

import { isCompleted, isCompletedOrReceived } from "@/lib/orders/completion";
import { FEE_TO_FOLLOW_SHORT } from "@/lib/orders/fee-to-follow-copy";
import { FREE_DELIVERY_CONFIRMATION_NOTICE } from "@/lib/orders/free-delivery";
import { Calendar, Check, ChevronDown, Store, Truck, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { CartThumbnail } from "@/components/features/orders/cart-thumbnail";
import { CancelOrderForm } from "@/components/features/orders/cancel-order-form";
import { FailedDeliveryChoices } from "@/components/features/orders/failed-delivery-choices";
import { isUnreachable } from "@/lib/orders/lalamove-failure-reason";
import { CancellationRefundLine, RequestCancellation } from "@/components/features/orders/request-cancellation";
import type { CancellationRefundStatus } from "@/lib/orders/cancellation-refund-status";
import type { CancelReview } from "@/lib/orders/cancel-review";
import type { CancellationStatus } from "@/lib/orders/cancellation-status";
import type { CancelRequestView } from "@/lib/orders/cancel-requests";
import { OrderFeedbackForm, type GivenFeedback } from "@/components/features/orders/order-feedback-form";
import { OrderReceivedButton } from "@/components/features/orders/order-received-button";
import { Button } from "@/components/ui/button";
import { PhotoViewer } from "@/components/ui/photo-viewer";
import { Skeleton } from "@/components/ui/skeleton";
import { TrackDelivery } from "@/components/features/orders/track-delivery";
import { DeclinedReturnNotice, OrderReturn } from "@/components/features/orders/order-return";
import { ReturnsList } from "@/components/features/orders/returns-list";
import { FilterChips } from "@/components/ui/filter-chips";
import { ListPagination } from "@/components/ui/list-pagination";
import { pageOf, paginate } from "@/lib/pagination";
import { PAYMENT_LABELS } from "@/lib/orders/payment-details";
import { isPrepaid } from "@/lib/orders/payment-methods";
import { OnlinePaymentUnavailable } from "@/components/features/orders/online-payment-unavailable";
import { PayOnlineButton } from "@/components/features/orders/pay-online-button";
import { formatPeso } from "@/lib/catalog/currency";
import {
  formatPlacedAt,
  needsPayment,
  paymentDeadline,
  isToRate,
  ONGOING_PHASES,
  orderBadges,
  orderPhaseOf,
  returnStateOf,
  type ReturnState,
  ORDER_TABS,
  orderTotalInCentavos,
  orderTrackerSteps,
  type OrderBadge,
  type OrderTab,
} from "@/lib/orders/order-view";
import { contactUsHref, customerCancelMode } from "@/lib/orders/customer-cancellable";
import type { Order } from "@/lib/orders/orders";
import type { CustomerReturn } from "@/lib/returns/customer-reads";
import type { ReturnOffer } from "@/lib/returns/return-offers";
import { countedReturns, returnStatusLabel } from "@/lib/returns/return-view";
import { cn } from "@/lib/utils";

export type OrderFeedbackSummary = GivenFeedback;
export type OrderWithFeedback = { order: Order & { returnState?: ReturnState }; feedback: OrderFeedbackSummary | null; returnInProgress: boolean; returnOffer?: ReturnOffer | null; cancellation?: CancellationStatus | null; cancelRequest?: CancelRequestView | null; failedDelivery?: { message: string; reason: string } | null; cancelReview?: CancelReview | null; cancellationRefund?: CancellationRefundStatus | null };

/** The Order's phase chip: Failed while a failed delivery waits to be rebooked. */
const phaseOf = ({ order, failedDelivery }: OrderWithFeedback) => orderPhaseOf(order, Boolean(failedDelivery));

/** True when the Order belongs under a chip: its phase, or To rate for a completed Order without a rating. Returns lists Returns instead. */
function onTab(entry: OrderWithFeedback, tab: OrderTab) {
  if (tab === "all") return true;
  if (tab === "to-rate") return isToRate(entry.order, entry.feedback !== null);
  if (tab === "ongoing") return ONGOING_PHASES.includes(phaseOf(entry));
  return phaseOf(entry) === tab;
}

/**
 * Ongoing first, or Failed when nothing is ongoing but a delivery failed (a failed delivery lists only under Failed);
 * a linked Order opens under its own phase (To rate when it still waits for a rating).
 */
function firstTab(linked: OrderWithFeedback | undefined, entries: OrderWithFeedback[]): OrderTab {
  if (linked) return onTab(linked, "to-rate") ? "to-rate" : phaseOf(linked);
  if (!entries.some((entry) => onTab(entry, "ongoing")) && entries.some((entry) => onTab(entry, "failed"))) return "failed";
  return "ongoing";
}

const badgeClass: Record<OrderBadge["tone"], string> = {
  lavender: "bg-lavender text-primary",
  neutral: "bg-surface-soft text-body",
  warning: "bg-warning-soft text-warning",
};

/** Order cards, and Returns, shown per page on My orders. */
export const ORDERS_PAGE_SIZE = 5;

/** The My orders list: filter chips over expandable Order cards, a page at a time. */
export function OrdersBrowser({ orders: entries, returns = [], focusOrderId, cancelFocus = false, onlinePayments = null }: { orders: OrderWithFeedback[]; returns?: CustomerReturn[]; focusOrderId?: number; cancelFocus?: boolean; onlinePayments?: OnlinePayments }) {
  const returnsByOrder = Map.groupBy(returns, ({ orderId }) => orderId);
  // Each Order's Returns decide whether it is still Delivered or already Completed (owner's decision, 2026-12-09).
  const orders = entries.map((entry) => ({ ...entry, order: { ...entry.order, returnState: returnStateOf(returnsByOrder.get(entry.order.id)) } }));
  // The earliest open phase first; a linked Order (?order=) opens under its own chip, on the page that holds it.
  const [filter, setFilter] = useState<OrderTab>(() => firstTab(orders.find(({ order }) => order.id === focusOrderId), orders));
  const [page, setPage] = useState(() => {
    const linked = orders.find(({ order }) => order.id === focusOrderId);
    if (!linked) return 1;
    const group = orders.filter((entry) => onTab(entry, filter));
    return pageOf(group.indexOf(linked), ORDERS_PAGE_SIZE);
  });
  const [returnsPage, setReturnsPage] = useState(1);
  const listTop = useRef<HTMLDivElement>(null);
  const [scrollToReturn, setScrollToReturn] = useState<number>();
  const [openIds, setOpenIds] = useState<Set<number>>(() => {
    const ids = new Set(filter === "all" ? [] : orders.filter((entry) => onTab(entry, filter)).slice(0, 1).map(({ order }) => order.id));
    // A Feedback request links here with ?order=: open that Order's card so its form shows.
    const linked = orders.find(({ order }) => order.id === focusOrderId);
    if (linked) ids.add(linked.order.id);
    return ids;
  });

  useEffect(() => {
    if (focusOrderId !== undefined) document.getElementById(`order-${focusOrderId}-feedback`)?.scrollIntoView?.({ block: "center" });
  }, [focusOrderId]);

  useEffect(() => {
    if (scrollToReturn !== undefined) document.getElementById(`return-${scrollToReturn}`)?.scrollIntoView?.({ block: "center" });
  }, [scrollToReturn]);

  const counts = new Map<string, number>([["all", orders.length], ["returns", countedReturns(returns)]]);
  for (const entry of orders) {
    counts.set(phaseOf(entry), (counts.get(phaseOf(entry)) ?? 0) + 1);
    if (onTab(entry, "to-rate")) counts.set("to-rate", (counts.get("to-rate") ?? 0) + 1);
    if (onTab(entry, "ongoing")) counts.set("ongoing", (counts.get("ongoing") ?? 0) + 1);
  }
  const visible = filter === "returns" ? [] : orders.filter((entry) => onTab(entry, filter));
  const shown = paginate(visible, page, ORDERS_PAGE_SIZE);
  const shownReturns = paginate(returns, returnsPage, ORDERS_PAGE_SIZE);

  function choose(next: OrderTab) {
    setFilter(next);
    // To rate opens its cards, so each rating form is ready.
    if (next === "to-rate") setOpenIds((current) => new Set([...current, ...orders.filter((entry) => onTab(entry, "to-rate")).map(({ order }) => order.id)]));
    setPage(1);
    setReturnsPage(1);
  }

  function turnPage(next: number) {
    if (filter === "returns") setReturnsPage(next);
    else setPage(next);
    listTop.current?.scrollIntoView?.({ block: "start" });
  }

  function showReturn(id: number) {
    setFilter("returns");
    setReturnsPage(pageOf(returns.findIndex((entry) => entry.id === id), ORDERS_PAGE_SIZE));
    setScrollToReturn(id);
  }

  function toggle(id: number) {
    setOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <div className="flex scroll-mt-24 flex-col gap-[30px]" ref={listTop}>
      <FilterChips chips={ORDER_TABS.map(({ id, label }) => ({ id, label, count: counts.get(id) }))} label="Filter orders" onChange={choose} value={filter} />
      {filter === "returns" ? (
        <>
          <ReturnsList returns={shownReturns.items} />
          <ListPagination firstIndex={shownReturns.firstIndex} label="Refund request pages" onPage={turnPage} page={shownReturns.page} pageCount={shownReturns.pageCount} shown={shownReturns.items.length} total={returns.length} />
        </>
      ) : visible.length === 0 ? (
        <p className="border border-line bg-white p-10 text-body" role="status">
          No orders in this view.
        </p>
      ) : (
        <>
          {shown.items.map(({ order, feedback, returnInProgress, returnOffer, cancellation, cancelRequest, failedDelivery, cancelReview, cancellationRefund }) => (
            <OrderCard failedDelivery={failedDelivery ?? null} feedback={feedback} key={order.id} onShowReturn={showReturn} orderReturns={returnsByOrder.get(order.id) ?? []} onToggle={() => toggle(order.id)} open={openIds.has(order.id)} order={order} returnInProgress={returnInProgress} returnOffer={returnOffer ?? null} cancellation={cancellation ?? null} cancelRequest={cancelRequest ?? null} cancelReview={cancelReview ?? null} cancellationRefund={cancellationRefund ?? null} onlinePayments={onlinePayments} openCancel={cancelFocus && order.id === focusOrderId} />
          ))}
          <ListPagination firstIndex={shown.firstIndex} label="Orders pages" onPage={turnPage} page={shown.page} pageCount={shown.pageCount} shown={shown.items.length} total={visible.length} />
        </>
      )}
    </div>
  );
}

function Badge({ badge }: { badge: OrderBadge }) {
  return (
    <span className={cn("rounded-full px-3 py-1 text-xs font-medium tracking-[0.35px]", badgeClass[badge.tone])}>{badge.text}</span>
  );
}

/** Set when Xendit is on: a confirmed prepaid Order shows Pay now instead of the proof form. */
export type OnlinePayments = { testMode: boolean } | null;

function orderTotal(order: Order) {
  const total = orderTotalInCentavos(order);
  return order.fulfillmentMethod === "delivery" && order.deliveryFeeInCentavos === null
    ? `${formatPeso(total)} + delivery`
    : formatPeso(total);
}

function OrderCard({
  order,
  feedback,
  open,
  returnInProgress,
  returnOffer,
  cancellation,
  cancelRequest,
  orderReturns,
  onShowReturn,
  onToggle,
  onlinePayments,
  openCancel = false,
  failedDelivery,
  cancelReview = null,
  cancellationRefund = null,
}: {
  cancelReview?: CancelReview | null;
  cancellationRefund?: CancellationRefundStatus | null;
  openCancel?: boolean;
  onlinePayments: OnlinePayments;
  failedDelivery: { message: string; reason: string } | null;
  order: OrderWithFeedback["order"];
  orderReturns: CustomerReturn[];
  onShowReturn: (id: number) => void;
  feedback: OrderFeedbackSummary | null;
  returnInProgress: boolean;
  returnOffer: ReturnOffer | null;
  cancellation: CancellationStatus | null;
  cancelRequest: CancelRequestView | null;
  open: boolean;
  onToggle: () => void;
}) {
  const badges = orderBadges(order, failedDelivery !== null);
  // To pay cancels at once, To ship asks a Manager, To receive onward cannot be cancelled (owner's decision, 2026-12-06).
  const cancelMode = customerCancelMode(order);
  const cancellable = cancelMode !== null || cancelRequest?.status === "waiting";
  const firstLine = order.lines[0];
  const summary = order.lines.map((line) => `${line.productName} · ${line.sizeLabel} × ${line.quantity}`).join("  ·  ");
  const detailsId = `order-${order.id}-details`;

  return (
    <article className="flex flex-col gap-6 border border-line bg-white p-6 sm:p-10">
      <div className="flex items-start gap-3.5">
        {firstLine ? <CartThumbnail size={64} url={firstLine.imageUrl} /> : null}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className={cn("font-serif text-primary", open ? "text-[28px] leading-[1.25]" : "text-[22px] leading-[1.3]")}>
            Order #{order.id}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {badges.map((badge) => <Badge badge={badge} key={badge.text} />)}
            {orderReturns.map((entry) => (
              <a
                className="rounded-full bg-lavender-soft px-3 py-1 text-xs font-medium tracking-[0.35px] text-primary underline-offset-4 hover:underline"
                href={`#return-${entry.id}`}
                key={entry.id}
                onClick={(event) => {
                  event.preventDefault();
                  onShowReturn(entry.id);
                }}
              >
                Return {entry.number} · {returnStatusLabel(entry.status)}
              </a>
            ))}
          </div>
          {open ? (
            <p className="text-xs tracking-[0.35px] text-muted">Placed {formatPlacedAt(order.createdAt)}</p>
          ) : (
            <>
              <p className="text-xs tracking-[0.35px] text-muted">{summary}</p>
              <p className="font-serif text-[22px] leading-[1.3] text-ink sm:hidden">{orderTotal(order)}</p>
            </>
          )}
        </div>
        {!open ? <p className="hidden font-serif text-[22px] leading-[1.3] text-ink sm:block">{orderTotal(order)}</p> : null}
        <button
          aria-controls={detailsId}
          aria-expanded={open}
          aria-label={open ? `Hide details for Order #${order.id}` : `Show details for Order #${order.id}`}
          className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-white text-ink transition-colors hover:bg-lavender-soft"
          onClick={onToggle}
          type="button"
        >
          <ChevronDown aria-hidden className={cn("size-[18px] transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open ? <OrderDetails detailsId={detailsId} failedDelivery={failedDelivery} feedback={feedback} order={order} cancellable={cancellable} openCancel={openCancel} returnInProgress={returnInProgress} returnOffer={returnOffer} cancellation={cancellation} cancelRequest={cancelRequest} cancelReview={cancelReview} cancellationRefund={cancellationRefund} onlinePayments={onlinePayments} /> : null}
    </article>
  );
}

function OrderDetails({
  order,
  feedback,
  cancellable,
  openCancel,
  returnInProgress,
  returnOffer,
  cancellation,
  cancelRequest,
  detailsId,
  onlinePayments,
  failedDelivery,
  cancelReview = null,
  cancellationRefund = null,
}: {
  cancelReview?: CancelReview | null;
  cancellationRefund?: CancellationRefundStatus | null;
  onlinePayments: OnlinePayments;
  failedDelivery: { message: string; reason: string } | null;
  order: OrderWithFeedback["order"];
  feedback: OrderFeedbackSummary | null;
  cancellable: boolean;
  openCancel: boolean;
  returnInProgress: boolean;
  returnOffer: ReturnOffer | null;
  cancellation: CancellationStatus | null;
  cancelRequest: CancelRequestView | null;
  detailsId: string;
}) {
  const steps = orderTrackerSteps(order, failedDelivery !== null);
  // Completed (received, a Return that reached its end, or the window closed): only Contact us is left to do.
  const completed = orderPhaseOf(order, failedDelivery !== null) === "completed";
  const pickup = order.fulfillmentMethod === "pickup";
  const address = order.deliveryAddress;
  const freeDelivery = !pickup && order.freeDelivery === true;
  const feePending = !pickup && order.deliveryFeeInCentavos === null && !freeDelivery;
  const total = orderTotalInCentavos(order);
  const payment = PAYMENT_LABELS[order.paymentMethod];
  // A paid Order says so, whether Xendit or (before online payment) Staff confirmed it.
  const paymentNote = !isPrepaid(order.paymentMethod) ? "" : order.paidAt ? (order.paidByName === "Xendit" ? " · paid online" : " · paid") : " · awaiting payment";

  return (
    <div className="flex flex-col gap-6" id={detailsId}>
      {failedDelivery !== null ? (
        <section aria-label="Delivery attempt failed" className="flex flex-col gap-1 bg-warning-soft p-[18px] text-warning">
          <p className="text-sm font-medium">The delivery attempt failed</p>
          <p className="text-sm">{failedDelivery.message}</p>
          {!isUnreachable(failedDelivery.reason) && cancellation?.status !== "declined" ? (
            <p className="mt-2 text-sm">
              We&apos;ll cancel this order and refund your payment once a manager approves. You&apos;re welcome to{" "}
              <Link className="font-medium underline underline-offset-2" href="/products">order again</Link> anytime.
            </p>
          ) : null}
        </section>
      ) : null}
      {steps ? (
        <ol aria-label="Order progress" className="flex">
          {steps.map((step, index) => (
            <li aria-current={step.state === "current" || step.state === "failed" ? "step" : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-2" key={step.label}>
              <div className="flex w-full items-center">
                <span className={cn("h-0.5 flex-1", index === 0 ? "bg-transparent" : steps[index - 1].state === "done" ? "bg-primary" : "bg-line")} />
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full",
                    step.state === "done" && "bg-primary text-white",
                    step.state === "current" && "border-[6px] border-primary bg-white",
                    step.state === "upcoming" && "border-2 border-line bg-white",
                    step.state === "failed" && "bg-warning text-white",
                  )}
                >
                  {step.state === "done" ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : null}
                  {step.state === "failed" ? <span aria-hidden className="text-sm font-bold leading-none" data-testid="failed-step-icon">!</span> : null}
                </span>
                <span className={cn("h-0.5 flex-1", index === steps.length - 1 ? "bg-transparent" : step.state === "done" ? "bg-primary" : "bg-line")} />
              </div>
              <span
                className={cn(
                  "text-center text-xs tracking-[0.35px]",
                  step.state === "current" ? "text-sm font-medium text-primary" : step.state === "failed" ? "text-sm font-medium text-warning" : step.state === "done" ? "text-ink" : "text-muted",
                )}
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      <dl className="grid gap-5 md:grid-cols-3">
        <MetaCard icon={pickup ? <Store aria-hidden className="size-5 text-primary" strokeWidth={1.5} /> : <Truck aria-hidden className="size-5 text-primary" strokeWidth={1.5} />} label="Fulfilment">
          {pickup ? "Store pickup · Antipolo" : fulfilmentLabel(order)}
        </MetaCard>
        <MetaCard icon={<Wallet aria-hidden className="size-5 text-primary" strokeWidth={1.5} />} label="Payment">
          {payment}{paymentNote}
        </MetaCard>
        <MetaCard icon={<Calendar aria-hidden className="size-5 text-primary" strokeWidth={1.5} />} label={pickup ? "Pickup" : "Deliver to"}>
          {pickup ? "Mon–Sat, 9:00am – 6:00pm" : address ? `${address.street}, ${address.barangay}, ${address.city}` : "Address on file"}
        </MetaCard>
      </dl>

      <ul className="flex flex-col gap-4">
        {order.lines.map((line) => (
          <li className="flex items-center gap-4" key={`${order.id}-${line.productName}-${line.sizeLabel}`}>
            <CartThumbnail size={64} url={line.imageUrl} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-sm font-medium tracking-[0.35px] text-ink">{line.productName}</p>
              <p className="whitespace-pre text-xs tracking-[0.35px] text-muted">{`${line.sizeLabel}  ×  ${line.quantity}`}</p>
            </div>
            <p className="text-sm font-medium tracking-[0.35px] text-ink">{formatPeso(line.priceInCentavos * line.quantity)}</p>
          </li>
        ))}
      </ul>

      <div className="h-px bg-line" />
      <dl className="flex flex-col gap-2 text-sm tracking-[0.35px] text-body">
        <Row label="Subtotal">{formatPeso(order.subtotalInCentavos)}</Row>
        <Row label={pickup ? "Pickup" : "Delivery fee"}>
          {pickup ? "Free" : freeDelivery ? "Delivery: Free" : feePending ? (typeof order.lalamoveQuoteInCentavos === "number" ? `${formatPeso(order.lalamoveQuoteInCentavos)} (Lalamove quote)` : "To be confirmed") : formatPeso(order.deliveryFeeInCentavos ?? 0)}
        </Row>
        <div className="flex items-center justify-between">
          <dt className="font-medium text-ink">Total</dt>
          <dd className="font-serif text-[22px] leading-[1.3] text-primary">{feePending ? (typeof order.lalamoveQuoteInCentavos === "number" ? formatPeso(total + order.lalamoveQuoteInCentavos) : `${formatPeso(total)} + delivery`) : formatPeso(total)}</dd>
        </div>
      </dl>
      {feePending ? <p className="text-right text-xs text-warning">{FEE_TO_FOLLOW_SHORT}</p> : null}
      {freeDelivery && order.status === "placed" ? <p className="text-right text-xs text-warning">{FREE_DELIVERY_CONFIRMATION_NOTICE}</p> : null}

      {/* A failed delivery: the rider card gives way to what the Customer can do next. */}
      {order.courier && order.status === "dispatched" && failedDelivery === null ? <TrackDelivery orderId={order.id} courier={order.courier} /> : null}
      {failedDelivery !== null && isUnreachable(failedDelivery.reason) ? (
        <FailedDeliveryChoices cancellation={cancellation} deliveryFeeInCentavos={order.deliveryFeeInCentavos ?? 0} orderId={order.id} refundInCentavos={(order.totalInCentavos ?? total) - (order.deliveryFeeInCentavos ?? 0)} />
      ) : null}

      {order.status === "delivered" || order.status === "received" ? <DeliveryPhoto fileId={order.deliveryPhotoFileId} courierProof={Boolean(order.courierProofOfDelivery)} removedAt={order.deliveryPhotoRemovedAt} orderId={order.id} /> : null}

      {order.status === "delivered" && order.fulfillmentMethod === "delivery" && !completed ? <MessageUsAboutOrder orderId={order.id} /> : null}

      {onlinePayments && needsPayment(order) ? (
        <PayOnlineButton
          amountInCentavos={order.totalInCentavos ?? total}
          deadline={formatPlacedAt(paymentDeadline(order))}
          method={PAYMENT_LABELS[order.paymentMethod]}
          orderId={order.id}
          testMode={onlinePayments.testMode}
        />
      ) : needsPayment(order) ? (
        <OnlinePaymentUnavailable />
      ) : null}

      {isCompletedOrReceived(order.status) ? <OrderFeedbackForm feedback={feedback} orderId={order.id} /> : null}

      {completed ? (
        <>
          {returnOffer?.declined ? <DeclinedReturnNotice declined={returnOffer.declined} /> : null}
          <div className="flex justify-end">
            <Button asChild size="pill-sm" variant="pill-outline"><Link href={contactUsHref(order.id)}>Contact us</Link></Button>
          </div>
        </>
      ) : isCompleted(order.status) && (returnOffer || !returnInProgress) ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {returnOffer ? <OrderReturn offer={returnOffer} orderId={order.id} /> : null}
          {!returnInProgress ? <OrderReceivedButton orderId={order.id} /> : null}
        </div>
      ) : null}

      {/* A Staff request to cancel this paid Order waits for a Manager (owner's request, 2026-12-13). */}
      {cancelReview && !cancellation && order.status !== "cancelled" ? (
        <RequestCancellation request={{ status: "waiting-manager", reason: cancelReview.reason, declineReason: null }} />
      ) : null}

      {cancellable ? (
        <CancelOrderForm defaultOpen={openCancel} key={`${cancelRequest?.requestId ?? "none"}:${cancelRequest?.status ?? "none"}`} mode={customerCancelMode(order)} orderId={order.id} request={cancelRequest} />
      ) : cancellation ? (
        <div className="flex flex-col gap-3">
          <RequestCancellation request={cancellation.status === "cancelled" && !cancellation.reason ? { ...cancellation, reason: order.cancelReason ?? null } : cancellation} />
        </div>
      ) : order.status === "cancelled" ? (
        // Cancelled before preparing (a Customer's request, or the shop turning it down): the reason is on the Order.
        <RequestCancellation request={{ status: "cancelled", reason: order.cancelReason ?? null, declineReason: null }} />
      ) : null}

      {order.status === "cancelled" ? <CancellationRefundLine refund={cancellationRefund} /> : null}
    </div>
  );
}

/**
 * "Not received" after Lalamove reported the drop-off Completed (epic-crms#914): the Customer opens a Ticket about the Order.
 * The Order stays delivered; the team checks Lalamove's proof of delivery with them.
 */
function MessageUsAboutOrder({ orderId }: { orderId: number }) {
  return (
    <p className="text-right text-xs tracking-[0.35px] text-muted">
      Didn&apos;t get your order, or something isn&apos;t right?{" "}
      <Link className="font-medium text-primary underline-offset-4 hover:underline" href={contactUsHref(orderId)}>Message us about this Order</Link>
    </p>
  );
}

/** The courier is named once the Order is on its way; "Delivered · Lalamove" after. Before dispatch it is just "Delivery". */
function fulfilmentLabel(order: Order) {
  const courier = order.courier?.name;
  if (!courier) return "Delivery";
  if (order.status === "dispatched") return courier;
  return order.status === "delivered" || order.status === "received" ? `Delivered · ${courier}` : "Delivery";
}

/** Staff's Delivery photo, or for an Order Lalamove delivered, Lalamove's proof of delivery (the recipient's signature or photo). */
function DeliveryPhoto({ orderId, fileId, courierProof, removedAt }: { orderId: number; fileId: string | null; courierProof: boolean; removedAt: Order["deliveryPhotoRemovedAt"] }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const src = `/api/orders/${orderId}/delivery-photo`;
  const fromCourier = !fileId && courierProof;
  const label = fromCourier ? "Proof of delivery · Lalamove" : "Delivery photo";
  const alt = fromCourier ? `Lalamove proof of delivery for Order #${orderId}` : `Delivery photo for Order #${orderId}`;
  const shown = Boolean(fileId) || fromCourier;
  return (
    <section aria-label={label} className="flex flex-col gap-2 bg-surface-soft p-[18px]">
      <p className="text-xs tracking-[0.35px] text-muted">{label}</p>
      {shown && failed ? (
        <p className="text-sm text-body">Photo unavailable</p>
      ) : shown ? (
        <>
          <button
            aria-label={`Enlarge ${label}`}
            className="relative flex max-h-80 min-h-40 max-w-sm cursor-zoom-in items-center justify-center bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            disabled={!loaded}
            onClick={() => setViewer(0)}
            type="button"
          >
            {loaded ? null : <Skeleton aria-hidden className="absolute inset-0 h-full w-full" data-testid="delivery-photo-loading" />}
            {/* eslint-disable-next-line @next/next/no-img-element -- the route redirects to a short-lived signed URL */}
            <img alt={alt} className={cn("max-h-80 w-auto max-w-full object-contain", loaded ? "opacity-100" : "opacity-0")} loading="lazy" onError={() => setFailed(true)} onLoad={() => setLoaded(true)} ref={(img) => { if (img?.complete && img.naturalWidth > 0) setLoaded(true); }} src={src} />
          </button>
          <PhotoViewer
            index={viewer}
            items={[{
              key: src,
              caption: label,
              // eslint-disable-next-line @next/next/no-img-element
              stage: <img alt={alt} className="max-h-full max-w-full object-contain" src={src} />,
              // eslint-disable-next-line @next/next/no-img-element
              thumbnail: <img alt="" className="size-full object-cover" src={src} />,
            }]}
            label={label}
            onIndexChange={setViewer}
          />
        </>
      ) : (
        <p className="text-sm text-body">{removedAt ? "The Delivery photo was removed." : "No photo"}</p>
      )}
    </section>
  );
}

function MetaCard({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 bg-surface-soft p-[18px]">
      {icon}
      <div className="flex min-w-0 flex-col gap-0.5 tracking-[0.35px]">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="text-sm font-medium text-ink">{children}</dd>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
