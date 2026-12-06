import type { Metadata } from "next";
import { createXenditClient, isTestMode, xenditConfig } from "@/lib/payments/xendit";
import { reconcilePendingPayments } from "@/lib/orders/settle-invoice";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CheckoutSkeleton } from "@/components/features/orders/checkout-skeleton";
import { LiveOrders } from "@/components/features/orders/live-orders";
import { OrderPlacedView } from "@/components/features/orders/order-placed";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { createOrderStore } from "@/lib/orders/orders";
import { loadPickupInstructions } from "@/lib/pickup/instructions";

export const metadata: Metadata = { title: "Your Order" };
export const dynamic = "force-dynamic";

async function OrderPlacedContent({ params }: { params: PageProps<"/checkout/placed/[id]">["params"] }) {
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const customer = await requireCustomer();
  // Back from Xendit: if its webhook is late, ask Xendit directly so a paid Order does not stay in To pay.
  const config = xenditConfig();
  if (config) await reconcilePendingPayments(getDatabase(), createXenditClient(config), { orderIds: [Number(id)], customerId: customer.userId });
  const orders = await createOrderStore(getDatabase()).listForCustomer(customer.userId);
  const order = orders.find((candidate) => candidate.id === Number(id));
  if (!order) notFound();

  const pickup = order.fulfillmentMethod === "pickup" ? await loadPickupInstructions() : null;
  return (
    <>
      {/* Xendit's webhook can land after the Customer is sent back: the receipt then appears without a reload. */}
      <LiveOrders />
      <OrderPlacedView onlinePayments={xenditConfig() ? { testMode: isTestMode(xenditConfig()) } : null} order={order} firstName={customer.firstName} pickup={pickup} />
    </>
  );
}

export default function OrderPlacedPage({ params }: PageProps<"/checkout/placed/[id]">) {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <OrderPlacedContent params={params} />
    </Suspense>
  );
}

