"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { requestRefundForFailedDelivery } from "@/app/(site)/(protected)/profile/orders/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useTrackedTransition } from "@/hooks/use-loading-bar";
import { formatPeso } from "@/lib/catalog/currency";
import type { CancellationStatus } from "@/lib/orders/cancellation-status";
import { announceChange } from "@/lib/live/tab-sync";

/**
 * After the rider could not reach the Customer (owner's decision, 2026-12-07) the payment stays: the Customer asks for
 * the refund here, or raises a Ticket. A refund moves money, so it is never optimistic: the dialog shows a spinner state
 * while the server answers, then the page refreshes and reads the request's status from the server.
 */
export function FailedDeliveryChoices({
  orderId,
  refundInCentavos,
  deliveryFeeInCentavos,
  cancellation,
}: {
  orderId: number;
  refundInCentavos: number;
  deliveryFeeInCentavos: number;
  cancellation: CancellationStatus | null;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string>();
  const [pending, startTransition] = useTrackedTransition();
  const declined = cancellation?.status === "declined";
  // Any request not declined is under way: the refund is never offered twice, and a declined one is final for the Customer.
  const requested = cancellation !== null && !declined;
  const progress = cancellation?.status === "cancelled" ? "Refunded"
    : cancellation?.status === "approved" ? "Refund approved · it's on its way"
    : "Refund requested · a manager is reviewing it";

  function confirm() {
    startTransition(async () => {
      const result: { ok: boolean; stale?: boolean; message?: string } = await requestRefundForFailedDelivery(orderId)
        .catch(() => ({ ok: false as const, message: "We couldn't send your refund request. Please try again." }));
      if (result.ok) {
        setMessage(undefined);
        setConfirming(false);
        announceChange({ kind: "order", id: orderId });
        router.refresh();
      } else {
        setMessage(result.message);
        setConfirming(false);
        if (result.stale) router.refresh();
      }
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {requested ? <p className="mr-auto text-sm font-medium text-primary" role="status">{progress}</p> : null}
        {declined ? <p className="mr-auto text-sm text-red-700">Your refund request was declined{cancellation?.declineReason ? `: ${cancellation.declineReason}` : "."}</p> : null}
        {cancellation === null ? (
          // Stays busy until the refreshed page shows the request's status, so it never reappears clickable in between.
          <Button disabled={pending} onClick={() => setConfirming(true)} size="pill-sm" type="button" variant="pill-outline">{pending ? "Requesting…" : "Request refund"}</Button>
        ) : null}
        <Button asChild size="pill-sm" variant="pill-outline"><Link href={`/support/new?order=${orderId}`}>Raise a ticket</Link></Button>
        {message ? <p className="basis-full text-right text-sm text-red-700" role="alert">{message}</p> : null}
      </div>

      <Dialog onOpenChange={(open) => !pending && setConfirming(open)} open={confirming}>
        <DialogContent className="text-center">
          <DialogTitle className="font-serif text-3xl leading-tight text-primary">Request a refund?</DialogTitle>
          <DialogDescription className="mt-4 leading-7 text-on-surface-variant">
            We&apos;ll refund {formatPeso(refundInCentavos)} (your delivery fee of {formatPeso(deliveryFeeInCentavos)} is kept because the rider couldn&apos;t reach you). A manager reviews it first.
          </DialogDescription>
          <div className="mt-8 flex flex-col-reverse justify-center gap-3 sm:flex-row">
            <Button disabled={pending} onClick={() => setConfirming(false)} size="lg" type="button" variant="outline">Go back</Button>
            <Button disabled={pending} onClick={confirm} size="lg" type="button">{pending ? "Requesting…" : "Yes, request refund"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
