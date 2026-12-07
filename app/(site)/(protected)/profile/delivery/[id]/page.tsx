import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DeliveryMapSkeleton } from "@/components/features/customer/skeletons";
import { LiveOrders } from "@/components/features/orders/live-orders";
import { BackToDeliveries, TrackOrder } from "@/components/features/orders/track-order";
import { PageHeading } from "@/components/ui/page-heading";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { customerDeliveryDetails } from "@/lib/orders/customer-delivery";
import { reconcileCustomerLalamove } from "@/lib/orders/lalamove-event-effects";
import { positiveIntegerField } from "@/lib/validators/fields";

export const metadata: Metadata = { title: "Track Order" };

export const dynamic = "force-dynamic";

/** Only the Customer's own Order with a courier booking; anything else is not found. Lalamove is read live on each open or Refresh. */
async function DeliveryMapContent({ params }: { params: PageProps<"/profile/delivery/[id]">["params"] }) {
  const { id } = await params;
  const orderId = positiveIntegerField("Order ID").safeParse(id);
  if (!orderId.success) notFound();
  const customer = await requireCustomer();
  // A completion or failed drop-off Lalamove reports, with its webhook missed, is applied before the page is read.
  await reconcileCustomerLalamove(getDatabase(), customer.userId, [orderId.data]);
  const delivery = await customerDeliveryDetails(getDatabase() as never, customer.userId, orderId.data);
  if (!delivery) notFound();

  return (
    <>
      <LiveOrders />
      <TrackOrder delivery={delivery} />
    </>
  );
}

export default function TrackOrderPage({ params }: PageProps<"/profile/delivery/[id]">) {
  return (
    <section className="flex flex-col gap-[30px]">
      <div className="flex flex-col gap-4">
        <BackToDeliveries />
        <PageHeading title="Track Order" />
      </div>
      <Suspense fallback={<DeliveryMapSkeleton />}>
        <DeliveryMapContent params={params} />
      </Suspense>
    </section>
  );
}
