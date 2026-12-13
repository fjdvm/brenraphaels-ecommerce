"use client";

import { formatPlacedAt } from "@/lib/orders/order-view";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, ExternalLink, Phone } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatPeso } from "@/lib/catalog/currency";
import type { CustomerDelivery } from "@/lib/orders/customer-delivery";
import { isDelivered, orderHref } from "@/lib/orders/deliveries";

// Leaflet touches `window`, so the map loads in the browser only; the panel shows at once.
const RouteMap = dynamic(() => import("./route-map").then((module) => module.RouteMap), {
  ssr: false,
  loading: () => <div aria-hidden className="h-[420px] w-full animate-pulse border border-line bg-lavender-soft lg:h-[calc(100dvh-300px)] lg:min-h-[480px]" />,
});

/** The plain link back to the Delivery list, above the page heading. */
export function BackToDeliveries() {
  return (
    <Link href="/profile/delivery" className="inline-flex w-fit items-center gap-1.5 text-sm text-primary hover:underline underline-offset-4">
      <ArrowLeft aria-hidden className="size-4" /> Deliveries
    </Link>
  );
}

/** What the courier's status means for the Customer, in plain words. */
export function statusLine(delivery: Pick<CustomerDelivery, "status" | "courierStatus" | "courier">): string {
  if (isDelivered(delivery)) return "Delivered";
  switch (delivery.courierStatus) {
    case "ASSIGNING_DRIVER": return "Finding you a rider";
    case "ON_GOING": return "Your rider is heading to the shop";
    case "PICKED_UP": return "Your rider is on the way to you";
    case "COMPLETED": return "Delivered";
    case "CANCELED": case "CANCELLED": case "REJECTED": case "EXPIRED": return "The booking was cancelled; we'll rebook it";
    default: return `On the way with ${delivery.courier}`;
  }
}

const time = (value: string | null) => value
  ? new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value))
  : null;
const km = (meters: number | null) => meters === null ? null : `${(meters / 1000).toFixed(1)} km`;
const minutes = (seconds: number | null) => seconds === null ? null : `about ${Math.max(1, Math.round(seconds / 60))} min`;

/**
 * Track Order (owner's decisions, 2026-12-01 and 2026-12-02, fjdvm/epic-crms#842): while a Lalamove booking is under way the
 * map is Lalamove's own live page, the only real-time rider position (Lalamove pushes none to us); otherwise it is the
 * shop's map with the road route. Beside it: status and timeline, the rider (name, photo, plate, Call rider), the Order,
 * and the proof of delivery. The live Orders socket refreshes the page when the Order changes; nothing refreshes on a timer.
 */
export function TrackOrder({ delivery }: { delivery: CustomerDelivery }) {
  const delivered = isDelivered(delivery);
  const rider = delivery.rider;
  const riderAt = rider?.location ? { lat: rider.location.lat, lng: rider.location.lng } : null;
  const eta = !delivered && delivery.route && !delivery.route.approximate ? minutes(delivery.route.durationSeconds) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-3">
        {!delivered && delivery.expectedDeliveryAt ? (
          <p className="mr-auto text-sm font-medium text-primary" data-testid="expected-delivery">Arrives by {formatPlacedAt(delivery.expectedDeliveryAt)}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <span className="border border-line bg-white px-3 py-2 text-sm text-ink">{delivery.courier}</span>
          {delivered ? (
            <Button asChild size="pill-sm" variant="pill">
              <Link href={orderHref(delivery.id)}>Go to order <ArrowRight aria-hidden className="size-4" /></Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-2">
          {delivery.liveMapUrl ? (
            <iframe
              className="h-[420px] w-full border border-line bg-white lg:h-[calc(100dvh-300px)] lg:min-h-[480px]"
              referrerPolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-popups"
              src={delivery.liveMapUrl}
              title={`Live delivery map for Order #${delivery.id}`}
            />
          ) : (
            <RouteMap shop={delivery.shop} dropOff={delivery.dropOff} rider={riderAt} route={delivery.route} title={`Map of the delivery for Order #${delivery.id}`} />
          )}
          <p className="text-xs text-muted">
            {delivery.liveMapUrl ? "Live map from Lalamove; it may stop updating after delivery. " : ""}
            {!delivery.liveMapUrl && delivery.route?.approximate ? "Approximate route (straight lines). " : ""}
            {!delivery.liveMapUrl && rider?.location?.updatedAt ? `Rider's last position as of ${time(rider.location.updatedAt)}. ` : ""}
            <a className="inline-flex items-center gap-1 text-primary underline underline-offset-4" href={delivery.trackingUrl} rel="noopener noreferrer" target="_blank">
              Open in {delivery.courier} <ExternalLink aria-hidden className="size-3" />
            </a>
          </p>
        </div>

        <aside aria-label="Delivery details" className="flex flex-col gap-4">
          <section className="border border-lavender bg-lavender-soft p-4">
            <p className="text-xs uppercase tracking-wide text-muted">Status</p>
            <p role="status" className="font-serif text-xl text-primary">{statusLine(delivery)}</p>
            {eta || km(delivery.distanceMeters) ? (
              <p className="mt-1 text-sm text-ink">{[eta, km(delivery.distanceMeters)].filter(Boolean).join(" · ")}</p>
            ) : null}
            <ol className="mt-4 flex flex-col gap-2">
              {delivery.timeline.map((step) => (
                <li key={step.key} className="flex items-start gap-3 text-sm">
                  <span aria-hidden className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${step.done ? "border-primary bg-primary text-white" : "border-line bg-white"}`}>
                    {step.done ? <Check className="size-3" /> : null}
                  </span>
                  <span className={step.done ? "text-ink" : "text-muted"}>
                    {step.label}{step.at ? <span className="text-muted"> · {time(step.at)}</span> : null}
                    <span className="sr-only">{step.done ? " (done)" : " (not yet)"}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section aria-label="Your rider" className="border border-line bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-muted">Your rider</p>
            {rider ? (
              <div className="mt-2 flex items-center gap-3">
                {rider.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the courier's own photo address
                  <img alt={rider.name ? `Photo of ${rider.name}` : "Rider's photo"} className="size-14 rounded-full border border-line object-cover" src={rider.photo} referrerPolicy="no-referrer" />
                ) : (
                  <span aria-hidden className="flex size-14 items-center justify-center rounded-full bg-lavender-soft font-serif text-lg text-primary">{rider.name?.[0] ?? "R"}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base text-ink">{rider.name ?? "Rider"}</p>
                  {rider.plate ? <p className="text-sm text-muted">Plate {rider.plate}</p> : null}
                </div>
                {rider.phone && !delivered ? (
                  <Button asChild size="pill-sm" variant="pill">
                    <a href={`tel:${rider.phone.replace(/[^\d+]/g, "")}`}><Phone aria-hidden className="size-4" /> Call rider</a>
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted">{delivered ? "Delivered." : "A rider will show here once one is assigned."}</p>
            )}
          </section>

          <section aria-label="Your order" className="border border-line bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-muted">Order #{delivery.id}</p>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {delivery.lines.map((line, index) => (
                <li key={index} className="flex justify-between gap-3">
                  <span className="text-ink">{line.product} · {line.size} × {line.quantity}</span>
                  <span className="text-muted">{formatPeso(line.priceInCentavos * line.quantity)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 flex flex-col gap-1 border-t border-line pt-3 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd>{formatPeso(delivery.subtotalInCentavos)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Delivery fee</dt><dd>{delivery.deliveryFeeInCentavos === null ? "—" : delivery.deliveryFeeInCentavos === 0 ? "Free" : formatPeso(delivery.deliveryFeeInCentavos)}</dd></div>
              {delivery.totalInCentavos !== null ? <div className="flex justify-between font-medium"><dt>Total</dt><dd>{formatPeso(delivery.totalInCentavos)}</dd></div> : null}
              <div className="flex justify-between"><dt className="text-muted">Payment</dt><dd>{delivery.paymentMethod === "cash-on-delivery" ? "Cash on Delivery" : delivery.paid ? "Paid online" : "Awaiting payment"}</dd></div>
            </dl>
            {delivery.address ? <p className="mt-3 text-sm text-muted">Deliver to: {delivery.address}</p> : null}
          </section>

          {delivered && (delivery.proofOfDeliveryUrl || delivery.deliveredAt) ? (
            <section aria-label="Proof of delivery" className="border border-line bg-white p-4">
              <p className="text-xs uppercase tracking-wide text-muted">Proof of delivery</p>
              {delivery.deliveredAt ? <p className="mt-2 text-sm text-ink">Delivered {formatPlacedAt(delivery.deliveredAt)}</p> : null}
              {delivery.proofOfDeliveryUrl ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- the courier's own photo address */}
                  <img alt={`Proof of delivery for Order #${delivery.id}`} className="mt-2 max-h-64 w-full border border-line object-contain" src={delivery.proofOfDeliveryUrl} referrerPolicy="no-referrer" />
                </>
              ) : null}
              <a className="mt-2 inline-block text-sm text-primary underline underline-offset-4" href={delivery.trackingUrl} rel="noreferrer" target="_blank">
                See the delivery details from {delivery.courier}
              </a>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
