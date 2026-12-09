"use client";

import { ArrowRight, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { payOrderOnline } from "@/app/(site)/(protected)/profile/orders/actions";
import { Button } from "@/components/ui/button";
import { formatPeso } from "@/lib/catalog/currency";
import { useTrackedTransition } from "@/hooks/use-loading-bar";
import { announceChange } from "@/lib/live/tab-sync";

/**
 * Takes the Customer to Xendit's secure page for this Order. Paying moves money, so nothing is optimistic: the button
 * spins until Xendit gives the page, and the Order turns Paid only when Xendit confirms by webhook. If the Order was already
 * paid (often in another tab), nothing opens: the page refreshes to show it, and the other tabs are told too.
 */
export function PayOnlineButton({ orderId, amountInCentavos, deadline, method, testMode = false }: {
  orderId: number; amountInCentavos: number; deadline: string; method: string; testMode?: boolean;
}) {
  const [isPending, startTransition] = useTrackedTransition();
  const [message, setMessage] = useState<string>();
  const router = useRouter();

  function pay() {
    setMessage(undefined);
    startTransition(async () => {
      const result = await payOrderOnline(orderId);
      if (result.ok) {
        window.location.assign(result.invoiceUrl);
        return;
      }
      setMessage(result.message);
      if (result.stale) {
        announceChange({ kind: "order", id: orderId });
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 bg-surface px-6 py-5 tracking-[0.35px]" data-testid="pay-online">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink">
          Pay <span className="font-medium">{formatPeso(amountInCentavos)}</span> with {method} by <span className="font-medium">{deadline}</span>
        </p>
        {testMode ? <span className="rounded-full bg-warning-soft px-3 py-1 text-xs font-medium text-warning" data-testid="test-payment">Test payment · no real money</span> : null}
      </div>
      <Button className="self-start" disabled={isPending} onClick={pay} size="pill-sm" type="button" variant="pill">
        {isPending ? "Opening secure page…" : "Pay now"}
        <ArrowRight aria-hidden className="size-4" />
      </Button>
      <p className="flex items-center gap-2 text-xs text-body"><ShieldCheck aria-hidden className="size-4 text-success" />Secure payment by Xendit. Your Order turns Paid by itself once Xendit confirms it.</p>
      {message ? <p className="text-sm font-medium text-warning" role="alert">{message}</p> : null}
    </div>
  );
}
