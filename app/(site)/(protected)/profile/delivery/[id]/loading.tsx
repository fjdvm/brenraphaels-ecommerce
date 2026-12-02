import { DeliveryMapSkeleton } from "@/components/features/customer/skeletons";
import { BackToDeliveries } from "@/components/features/orders/track-order";
import { PageHeading } from "@/components/ui/page-heading";

export default function Loading() {
  return (
    <section className="flex flex-col gap-[30px]">
      <div className="flex flex-col gap-4">
        <BackToDeliveries />
        <PageHeading eyebrow="Delivery" title="Track Order" />
      </div>
      <DeliveryMapSkeleton />
    </section>
  );
}
