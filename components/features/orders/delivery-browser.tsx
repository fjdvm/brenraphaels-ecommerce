"use client";

import { useState } from "react";

import { DeliveryList } from "@/components/features/orders/delivery-list";
import { FilterChips } from "@/components/ui/filter-chips";
import { DELIVERY_TABS, deliveryPhaseOf, type Delivery, type DeliveryTab } from "@/lib/orders/deliveries";

/** The Delivery page: phase chips (To receive first when one is on the way) over the delivery cards. */
export function DeliveryBrowser({ deliveries }: { deliveries: Delivery[] }) {
  const [filter, setFilter] = useState<DeliveryTab>(() => (deliveries.some((delivery) => deliveryPhaseOf(delivery) === "to-receive") ? "to-receive" : "all"));
  const counts = new Map<string, number>([["all", deliveries.length]]);
  for (const delivery of deliveries) counts.set(deliveryPhaseOf(delivery), (counts.get(deliveryPhaseOf(delivery)) ?? 0) + 1);
  const visible = deliveries.filter((delivery) => filter === "all" || deliveryPhaseOf(delivery) === filter);

  return (
    <div className="flex flex-col gap-[30px]">
      <FilterChips chips={DELIVERY_TABS.map(({ id, label }) => ({ id, label, count: counts.get(id) }))} label="Filter deliveries" onChange={setFilter} value={filter} />
      {visible.length === 0 ? (
        <p className="border border-line bg-white p-10 text-body" role="status">
          No deliveries in this view.
        </p>
      ) : (
        <DeliveryList deliveries={visible} key={filter} />
      )}
    </div>
  );
}
