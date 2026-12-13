import type { Metadata } from "next";
import { createXenditClient, isTestMode, xenditConfig } from "@/lib/payments/xendit";
import { reconcilePendingPayments } from "@/lib/orders/settle-invoice";
import { reconcileCustomerLalamove } from "@/lib/orders/lalamove-event-effects";
import { orderPhaseOf } from "@/lib/orders/order-view";
import Link from "next/link";
import { Suspense } from "react";

import { OrderAssistant } from "@/components/features/assistant/order-assistant";
import { AccountEmptyState } from "@/components/features/customer/account-empty-state";
import { OrdersSkeleton } from "@/components/features/customer/skeletons";
import { OrdersBrowser } from "@/components/features/orders/orders-browser";
import { Button } from "@/components/ui/button";
import { PageHeading } from "@/components/ui/page-heading";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { listCustomerCancellations } from "@/lib/orders/cancellation-status";
import { listCustomerCancelRequests } from "@/lib/orders/cancel-requests";
import { listCustomerCancelReviews } from "@/lib/orders/cancel-review";
import { listCustomerCancellationRefunds } from "@/lib/orders/cancellation-refund-status";
import { createOrderFeedbackStore } from "@/lib/orders/feedback";
import { createOrderReceiptStore } from "@/lib/orders/receipt";
import { createOrderStore } from "@/lib/orders/orders";
import { isCompletedOrReceived } from "@/lib/orders/completion";
import { openFailedDeliveries } from "@/lib/orders/open-failed-deliveries";
import { listCustomerReturns } from "@/lib/returns/customer-reads";
import { createReturnOfferStore } from "@/lib/returns/return-offers";

function onlinePaymentsFlag() {
  const config = xenditConfig();
  return config ? { testMode: isTestMode(config) } : null;
}

export const metadata: Metadata = { title: "My orders" };

export const dynamic = "force-dynamic";

async function OrdersPageContent({ searchParams }: { searchParams: PageProps<"/profile/orders">["searchParams"] }) {
  const { order: orderParam, action: actionParam } = await searchParams;
  const focusOrderId = typeof orderParam === "string" && /^\d+$/.test(orderParam) ? Number(orderParam) : undefined;
  const customer = await requireCustomer();
  const store = createOrderStore(getDatabase());
  let orders = await store.listForCustomer(customer.userId);
  // Opening My orders checks any Order still in To pay with Xendit, in case its webhook was late (never on a timer).
  const config = xenditConfig();
  const toPay = orders.filter((order) => orderPhaseOf(order) === "to-pay").map((order) => order.id);
  if (config && toPay.length > 0) {
    const paid = await reconcilePendingPayments(getDatabase(), createXenditClient(config), { orderIds: toPay, customerId: customer.userId });
    if (paid.length > 0) orders = await store.listForCustomer(customer.userId);
  }
  // The same for To receive: a Lalamove delivery completed while its webhook was missed moves to Completed now.
  const withLalamove = orders.filter((order) => order.status === "dispatched" && order.courier?.name === "Lalamove").map((order) => order.id);
  if (withLalamove.length > 0 && (await reconcileCustomerLalamove(getDatabase(), customer.userId, withLalamove)).length > 0) {
    orders = await store.listForCustomer(customer.userId);
  }
  const feedbackStore = createOrderFeedbackStore(getDatabase());
  const withReturnInProgress = await createOrderReceiptStore(getDatabase()).orderIdsWithReturnInProgress(customer.userId);
  const returnOffers = await createReturnOfferStore(getDatabase()).forCustomer(customer.userId, orders);
  const returns = await listCustomerReturns(getDatabase(), customer.userId);
  const cancellations = await listCustomerCancellations(getDatabase(), customer.userId);
  const cancelRequests = await listCustomerCancelRequests(getDatabase(), customer.userId);
  const cancelReviews = await listCustomerCancelReviews(getDatabase(), customer.userId);
  const cancellationRefunds = await listCustomerCancellationRefunds(getDatabase(), customer.userId);
  const failed = await openFailedDeliveries(getDatabase(), orders.filter((order) => order.status === "dispatched").map((order) => order.id));
  const withFeedback = await Promise.all(
    orders.map(async (order) => {
      const feedback = isCompletedOrReceived(order.status) ? await feedbackStore.forOrder(customer.userId, order.id) : undefined;
      return { order, feedback: feedback ? { rating: feedback.rating, comment: feedback.comment, createdAt: feedback.createdAt } : null, returnInProgress: withReturnInProgress.has(order.id), returnOffer: returnOffers.get(order.id) ?? null, cancellation: cancellations.get(order.id) ?? null, cancelRequest: cancelRequests.get(order.id) ?? null, failedDelivery: failed.get(order.id) ?? null, cancelReview: cancelReviews.get(order.id) ?? null, cancellationRefund: cancellationRefunds.get(order.id) ?? null };
    }),
  );

  if (orders.length === 0) {
    return (
      <>
        <AccountEmptyState title="No orders yet" description="Your past and upcoming orders will appear here.">
          <Button asChild className="mt-2" size="pill-lg" variant="pill">
            <Link href="/products">Shop now</Link>
          </Button>
        </AccountEmptyState>
      </>
    );
  }

  return (
    <>
      <OrderAssistant pageOrderId={focusOrderId} />
      <OrdersBrowser onlinePayments={onlinePaymentsFlag()} focusOrderId={focusOrderId} cancelFocus={actionParam === "cancel"} orders={withFeedback} returns={returns} />
    </>
  );
}

export default function OrdersPage({ searchParams }: PageProps<"/profile/orders">) {
  return (
    <section className="flex flex-col gap-[30px]">
      <PageHeading eyebrow="My account" title="My orders" />
      <Suspense fallback={<OrdersSkeleton />}>
        <OrdersPageContent searchParams={searchParams} />
      </Suspense>
    </section>
  );
}
