"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";

import { ReturnRequestForm } from "@/components/features/orders/return-request-form";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { announceChange } from "@/lib/live/tab-sync";
import { cancelReturn } from "@/lib/returns/return-client";
import type { ReturnOffer } from "@/lib/returns/return-offers";
import { returnsOpenFor } from "@/lib/returns/return-rules";
import { returnWindow } from "@/lib/returns/return-window";

const clockStepMs = 30_000;
const clockNow = () => Math.floor(Date.now() / clockStepMs) * clockStepMs;
function subscribeToClock(onChange: () => void) {
  const timer = setInterval(onChange, clockStepMs);
  return () => clearInterval(timer);
}

/**
 * A delivered Order's Return controls: the Return button with the time left, the closed-window note, or a
 * Requested Return the Customer can still cancel. The server decides the exact cutoff on submit.
 */
export function OrderReturn({ orderId, offer }: { orderId: number; offer: ReturnOffer }) {
  const router = useRouter();
  // The clock is undefined on the server, so server and browser markup agree; it ticks every 30 seconds.
  const now = useSyncExternalStore(subscribeToClock, clockNow, () => undefined);
  const [formOpen, setFormOpen] = useState(false);
  // The form stays mounted after the Customer confirms, so a refusal can reopen it with everything they typed.
  const [formMounted, setFormMounted] = useState(false);
  const [sending, setSending] = useState(false);

  const [requestedNumber, setRequestedNumber] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [message, setMessage] = useState<string>();

  async function confirmCancel() {
    if (!offer.requested) return;
    setPending(true);
    const result = await cancelReturn(offer.requested.id);
    setPending(false);
    setCancelling(false);
    if (result.ok) {
      setCancelled(true);
      setMessage(undefined);
      announceChange({ kind: "return", id: offer.requested.id });
      router.refresh();
    } else {
      // Often cancelled or reviewed already in another tab: show the reason and the Return as it is now.
      setMessage(result.message);
      router.refresh();
    }
  }

  if (cancelled) return <p className="text-sm font-medium text-primary" role="status">Refund request cancelled.</p>;

  if (requestedNumber) {
    return <p className="text-sm font-medium text-primary" role="status">Return {requestedNumber} requested. We will email you once it is reviewed.</p>;
  }

  if (offer.requested) {
    return (
      <>
        <p className="text-sm text-body">Return {offer.requested.number} requested.</p>
        <Button onClick={() => setCancelling(true)} size="pill-sm" type="button" variant="pill-outline">Cancel return</Button>
        {message ? <p className="basis-full text-right text-sm text-red-700" role="alert">{message}</p> : null}
        <Dialog onOpenChange={(open) => !pending && setCancelling(open)} open={cancelling}>
          <DialogContent className="text-center">
            <DialogTitle className="font-serif text-3xl leading-tight text-primary">Cancel this refund request?</DialogTitle>
            <DialogDescription className="mt-4 leading-7 text-on-surface-variant">
              Return {offer.requested.number} will be cancelled. If the Return window is still open, you can request a new one.
            </DialogDescription>
            <div className="mt-8 flex flex-col-reverse justify-center gap-3 sm:flex-row">
              <Button disabled={pending} onClick={() => setCancelling(false)} size="lg" type="button" variant="outline">Keep request</Button>
              <Button loading={pending} onClick={confirmCancel} size="lg" type="button">{pending ? "Cancelling…" : "Yes, cancel request"}</Button>
            </div>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  // A declined Return is final for the Order: say so, with the reason, instead of offering a new Return.
  if (offer.declined) return <DeclinedReturnNotice declined={offer.declined} />;

  // Returns are for Orders paid online; Cash on Delivery Returns are switched off for now (2026-12-06).
  if (!returnsOpenFor(offer.paymentMethod)) return null;
  if (offer.deliveredAtMs === null || now === undefined) return null;
  const window = returnWindow(offer.deliveredAtMs, now, offer.windowExtended);
  if (window.state === "closed") return <p className="text-sm text-muted">Refund window closed</p>;
  if (!offer.lines.some((line) => line.returnable)) return null;

  return (
    <>
      {sending ? (
        <p className="inline-flex items-center gap-1.5 text-sm font-medium text-primary" role="status"><Spinner />Refund requested. Sending…</p>
      ) : (
        <>
          <span className="text-xs tracking-[0.35px] text-muted">{window.timeLeft}</span>
          <Button onClick={() => { setFormMounted(true); setFormOpen(true); }} size="pill-sm" type="button" variant="pill-outline">Request a refund</Button>
        </>
      )}
      {formMounted ? (
        <ReturnRequestForm
          lines={offer.lines}
          paymentMethod={offer.paymentMethod}
          refundable={offer.refundable}
          savedRefundDestination={offer.savedRefundDestination}
          onOpenChange={setFormOpen}
          onSending={() => { setFormOpen(false); setSending(true); }}
          onRequested={(number) => {
            setSending(false);
            setFormMounted(false);
            setRequestedNumber(number);
            announceChange({ kind: "return", id: orderId });
            router.refresh();
          }}
          onFailed={() => { setSending(false); setFormOpen(true); router.refresh(); }}
          open={formOpen}
          orderId={orderId}
        />
      ) : null}
    </>
  );
}

/** Why the Order can no longer be returned: shown on a Delivered card and kept, read-only, once the Order is Completed. */
export function DeclinedReturnNotice({ declined }: { declined: NonNullable<ReturnOffer["declined"]> }) {
  return (
    <p className="basis-full bg-warning-soft p-[18px] text-sm text-warning" role="status">
      Return {declined.number} was declined, so this Order can no longer be returned.
      {declined.reason ? <><br /><span className="font-medium">Reason for decline:</span> {declined.reason}</> : null}
    </p>
  );
}
