"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";

import { cancelOrder, withdrawCancelRequest, type OrderCancellationState } from "@/app/(site)/(protected)/profile/orders/actions";
import { CharacterCount } from "@/components/ui/character-count";
import { Button } from "@/components/ui/button";
import type { CancelRequestView } from "@/lib/orders/cancel-requests";
import { contactUsHref, type CustomerCancelMode } from "@/lib/orders/customer-cancellable";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useReportLoading, useTrackedTransition } from "@/hooks/use-loading-bar";
import { announceChange } from "@/lib/live/tab-sync";

const initialState: OrderCancellationState = {};

/**
 * Why a stale tab's click did nothing ("You already asked…"), kept for the Order across the refresh that follows: the refresh
 * redraws this form (it is keyed on the request), which would otherwise drop the message the moment it appears.
 */
const staleNotices = new Map<number, string>();
export const CANCEL_REASONS = ["I entered the wrong address", "I ordered by mistake", "I want to change my order", "Other reason"] as const;

/**
 * The Order card's footer, by phase (owner's decision, 2026-12-06). To pay (`instant`): "Cancel order" asks why and cancels at once,
 * since nothing was paid. To ship (`request`): it sends a request a Manager decides, so the Order stays as it is until then, and the
 * Customer can withdraw it. Once packing has started (`contact`, owner's decision 2026-12-07) there is no request: "Contact us" opens
 * a Ticket about the Order. Neither is optimistic: cancelling releases stock and emails. `defaultOpen` lets a link open the dialog.
 * Shown from the server's `request`, never a local flag alone: the parent keys this form on the request, so when another tab
 * asks or withdraws, the refresh redraws it. A click from a stale tab is refused by the server and the page refreshes.
 */
export function CancelOrderForm({ orderId, mode, defaultOpen = false, request = null }: { orderId: number; mode: CustomerCancelMode | null; defaultOpen?: boolean; request?: CancelRequestView | null }) {
  // The answer is handled here, before React applies it: the server sends the refreshed page with it, and the card is
  // redrawn for the new request in the same render, so an effect on this form would never run.
  const [state, action, pending] = useActionState(async (previous: OrderCancellationState, formData: FormData) => {
    const result = await cancelOrder(previous, formData);
    if (result.stale && result.message) staleNotices.set(orderId, result.message);
    if ((result.requested && !result.stale) || result.cancelled) announceChange({ kind: "order", id: orderId });
    return result;
  }, initialState);
  useReportLoading(pending);
  const [open, setOpen] = useState(defaultOpen);
  const router = useRouter();
  // Tell the other tabs once something changed, and refresh this one when it turned out to be stale.
  useEffect(() => {
    if (state.stale) router.refresh();
  }, [state, router]);
  // Read once when the refreshed form mounts, then forgotten so it shows only this once.
  const [carriedNotice] = useState(() => staleNotices.get(orderId) ?? null);
  useEffect(() => { staleNotices.delete(orderId); }, [orderId]);
  // A stale answer closes the dialog and shows why; opening it again (the page has refreshed by then) starts afresh.
  const [reopenedAfter, setReopenedAfter] = useState<OrderCancellationState | null>(null);
  const staleShown = state.stale === true && reopenedAfter !== state;
  const [choice, setChoice] = useState<(typeof CANCEL_REASONS)[number]>(CANCEL_REASONS[0]);
  const [other, setOther] = useState("");
  const reason = choice === "Other reason" ? other.trim() : choice;
  const [withdrawing, startWithdraw] = useTrackedTransition();
  const [withdrawMessage, setWithdrawMessage] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState(false);
  const waiting = !withdrawn && (state.requested === true || request?.status === "waiting");
  const declined = !state.requested && request?.status === "declined" ? request : null;
  const instant = mode === "instant";
  const withdraw = () => startWithdraw(async () => {
    setWithdrawMessage(null);
    const result = await withdrawCancelRequest(orderId);
    if (result.ok) {
      setWithdrawn(true);
      announceChange({ kind: "order", id: orderId });
    } else {
      setWithdrawMessage(result.message);
      if (result.stale) {
        staleNotices.set(orderId, result.message);
        router.refresh();
      }
    }
  });

  if (state.cancelled) return <p className="text-sm font-medium text-primary" role="status">Order cancelled. Nothing was charged, and we emailed you a confirmation.</p>;
  if (!waiting && mode === null) return null;
  if (!waiting && (mode === "contact" || state.packingStarted)) return <PackingStarted orderId={orderId} />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="mr-auto text-xs tracking-[0.35px] text-muted">{waiting
          ? "Your cancellation request is waiting for a manager to review it. Your order stays as it is until then."
          : instant
            ? "You haven't paid yet, so you can cancel this order straight away."
            : "You can ask to cancel until we start packing; a manager reviews every request."}</p>
        {waiting ? (
          <Button loading={withdrawing} onClick={withdraw} size="pill-sm" type="button" variant="pill-outline">{withdrawing ? "Withdrawing…" : "Withdraw request"}</Button>
        ) : (
          <Button onClick={() => { setWithdrawn(false); setReopenedAfter(state); setOpen(true); }} size="pill-sm" type="button" variant="pill-outline">{instant ? "Cancel order" : "Request cancellation"}</Button>
        )}
      </div>
      <Dialog onOpenChange={(next) => !pending && setOpen(next)} open={open && !waiting && !staleShown}>
        <DialogContent>
          <form action={action}>
            <input name="orderId" type="hidden" value={orderId} />
            <input name="reason" type="hidden" value={reason} />
            {mode === "instant" || mode === "request" ? <input name="expectedMode" type="hidden" value={mode} /> : null}
            <DialogTitle className="font-serif text-3xl leading-tight text-primary">{instant ? `Cancel order #${orderId}?` : `Ask to cancel order #${orderId}?`}</DialogTitle>
            <DialogDescription className="mt-3 leading-7 text-on-surface-variant">{instant
              ? "Tell us why you need to cancel. Your order is cancelled straight away and its items go back on sale. Nothing is charged."
              : "Tell us why you need to cancel. A manager will review your request and email you the decision. If you already paid, the refund goes back through Xendit once it is approved. Your order is not cancelled until then."}</DialogDescription>
            <fieldset className="mt-5 flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium text-ink">Why do you want to cancel?</legend>
              {CANCEL_REASONS.map((value) => (
                <label className={`flex items-center gap-3 border px-4 py-3 text-sm ${choice === value ? "border-primary bg-surface" : "border-outline-variant"}`} key={value}>
                  <input checked={choice === value} name="cancel-reason" onChange={() => setChoice(value)} type="radio" />
                  {value}
                </label>
              ))}
            </fieldset>
            {choice === "Other reason" ? (
              <>
              <textarea aria-label="Tell us why" className="mt-3 w-full border border-outline-variant p-3 text-sm" maxLength={1000} onChange={(e) => setOther(e.target.value)} value={other} />
              <CharacterCount className="mt-1" length={other.length} max={1000} />
              </>
            ) : null}
            {state.message ? <p className="mt-3 text-sm text-red-700" role="alert">{state.message}</p> : null}
            <div className="mt-6 flex flex-col-reverse justify-end gap-3 sm:flex-row">
              <Button disabled={pending} onClick={() => setOpen(false)} size="lg" type="button" variant="outline">Keep my order</Button>
              <Button disabled={!reason} loading={pending} size="lg" type="submit">{pending ? (instant ? "Cancelling…" : "Sending…") : (instant ? "Cancel order" : "Send request")}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {waiting ? <p className="text-sm font-medium text-primary" role="status">Cancellation requested. A manager will review it and we will email you the decision.</p> : null}
      {carriedNotice && !staleShown && !withdrawMessage ? <p className="text-sm text-body" role="status">{carriedNotice}</p> : null}
      {staleShown && state.message ? <p className="text-sm text-body" role="status">{state.message}</p> : null}
      {declined && !waiting ? <p className="text-sm text-body" role="status">Your last request was declined{declined.decidedByName ? ` by ${declined.decidedByName}` : ""}: {declined.declineReason}. Your order carries on.</p> : null}
      {withdrawMessage ? <p className="text-sm text-red-700" role="alert">{withdrawMessage}</p> : null}
    </div>
  );
}

/** The request window closed when packing started: the Customer writes to the shop instead, in a Ticket about the Order. */
function PackingStarted({ orderId }: { orderId: number }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="mr-auto text-xs tracking-[0.35px] text-muted" role="status">Packing has started, so this order can no longer be cancelled here.</p>
      <Button asChild size="pill-sm" variant="pill-outline"><Link href={contactUsHref(orderId)}>Contact us</Link></Button>
    </div>
  );
}
