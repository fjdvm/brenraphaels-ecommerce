"use client";

import { useState } from "react";

import { DeliveryList } from "@/components/features/orders/delivery-list";
import { FilterChips } from "@/components/ui/filter-chips";
import { deliveryFilterOf, type Delivery } from "@/lib/orders/deliveries";
import { ORDER_FILTERS, type OrderFilter } from "@/lib/orders/order-view";

/** The Delivery page: status chips (Ongoing first) over the delivery cards. */
export function DeliveryBrowser({ deliveries }: { deliveries: Delivery[] }) {
  const [filter, setFilter] = useState<OrderFilter | "all">("ongoing");
  const counts = new Map<string, number>([["all", deliveries.length]]);
  for (const delivery of deliveries) counts.set(deliveryFilterOf(delivery), (counts.get(deliveryFilterOf(delivery)) ?? 0) + 1);
  const visible = deliveries.filter((delivery) => filter === "all" || deliveryFilterOf(delivery) === filter);

  return (
    <div className="flex flex-col gap-[30px]">
      <FilterChips chips={ORDER_FILTERS.map(({ id, label }) => ({ id, label, count: counts.get(id) }))} label="Filter deliveries" onChange={setFilter} value={filter} />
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
