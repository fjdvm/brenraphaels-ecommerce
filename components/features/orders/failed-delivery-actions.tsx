"use client";

import Link from "next/link";
import { useState } from "react";

import { requestFailedDeliveryRefund } from "@/app/(site)/(protected)/profile/orders/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTrackedTransition } from "@/hooks/use-loading-bar";
import { formatPeso } from "@/lib/catalog/currency";
import type { FailedDeliveryOptions } from "@/lib/orders/failed-delivery-options";

/**
 * What the Customer can do after a failed delivery (owner's decision, 2026-12-06): ask for a refund, which a Manager
 * approves (the delivery fee is kept), or message the shop to have it delivered again for a new delivery fee. The refund
 * request waits for the server: it starts a money decision, so it is never shown as sent before it is.
 */
export function FailedDeliveryActions({ orderId, options }: { orderId: number; options: FailedDeliveryOptions }) {
  const [open, setOpen] = useState(false);
  const [sending, startSending] = useTrackedTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const redeliverHref = options.ticketId ? `/support/${options.ticketId}` : `/support/new?order=${orderId}`;
  const send = () => startSending(async () => {
    setMessage(null);
    const result = await requestFailedDeliveryRefund(orderId);
    if (result.ok) { setSent(true); setOpen(false); } else setMessage(result.message);
  });

  if (sent) return <p className="text-sm font-medium text-primary" role="status">Refund requested. A manager will review it and we will email you the decision.</p>;
  const fee = options.redeliveryFee;
  if (fee?.status === "paid") return <p className="text-sm font-medium text-primary" role="status">Delivery fee paid. We&apos;re booking a new rider and will email you their details.</p>;

  return (
    <div className="flex flex-wrap items-center gap-3">
      {fee?.status === "waiting" ? (
        <Button asChild size="pill-sm" variant="pill">
          <a href={fee.invoiceUrl} rel="noreferrer">Pay {formatPeso(fee.amountInCentavos)} to deliver again</a>
        </Button>
      ) : null}
      <Button asChild size="pill-sm" variant="pill-outline">
        <Link href={redeliverHref}>Ask to redeliver</Link>
      </Button>
      {options.canRequestRefund ? (
        <Button onClick={() => setOpen(true)} size="pill-sm" type="button" variant="pill-outline">Request refund</Button>
      ) : null}
      {message && !open ? <p className="text-sm text-red-700" role="alert">{message}</p> : null}
      <Dialog onOpenChange={(next) => !sending && setOpen(next)} open={open}>
        <DialogContent>
          <DialogTitle className="font-serif text-3xl leading-tight text-primary">Request a refund for order #{orderId}?</DialogTitle>
          <DialogDescription className="mt-3 leading-7 text-on-surface-variant">
            A manager will review your request and email you the decision. Once approved, your payment goes back through Xendit,
            less the delivery fee, because the rider made the trip. If you&apos;d rather have it delivered again, message us instead.
          </DialogDescription>
          {message ? <p className="mt-3 text-sm text-red-700" role="alert">{message}</p> : null}
          <div className="mt-6 flex flex-col-reverse justify-end gap-3 sm:flex-row">
            <Button disabled={sending} onClick={() => setOpen(false)} size="lg" type="button" variant="outline">Keep my order</Button>
            <Button aria-busy={sending} disabled={sending} onClick={send} size="lg" type="button">{sending ? "Sending…" : "Request refund"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
