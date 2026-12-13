"use client";

import { formatPeso } from "@/lib/catalog/currency";
import type { CancellationStatus } from "@/lib/orders/cancellation-status";
import type { CancellationRefundStatus } from "@/lib/orders/cancellation-refund-status";
import { parseCancelReason } from "@/lib/orders/cancel-reasons";

/** The shop's reason as its label and note (owner's request, 2026-12-13); any other text as written. */
function Reason({ text }: { text: string | null | undefined }) {
  const value = text?.trim();
  if (!value) return null;
  const parsed = parseCancelReason(value);
  if (!parsed) return <p className="text-sm text-body">Reason: {value}</p>;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-sm text-body">Reason: {parsed.label}</p>
      {parsed.note ? <p className="text-sm text-muted">{parsed.note}</p> : null}
    </div>
  );
}

/**
 * Shows a cancellation that already exists: in review while a Manager decides, approved, cancelled or declined, with the
 * reason the shop gave (owner's request, 2026-12-13). Customers can no longer start one once the shop starts preparing an
 * Order.
 */
export function RequestCancellation({ request }: { request: CancellationStatus | null }) {
  const status = request?.status;
  if (status === "waiting-manager") {
    return (
      <div className="flex flex-col gap-1" role="status">
        <p className="text-sm font-medium text-primary">Cancellation in review</p>
        <p className="text-sm text-body">We&apos;ll email you when a Manager decides.</p>
        <Reason text={request?.reason} />
      </div>
    );
  }
  if (status === "approved") {
    return (
      <div className="flex flex-col gap-1" role="status">
        <p className="text-sm font-medium text-primary">Cancellation approved</p>
        <p className="text-sm text-body">We&apos;re finishing the stock and refund steps.</p>
        <Reason text={request?.reason} />
      </div>
    );
  }
  if (status === "cancelled") {
    return (
      <div className="flex flex-col gap-1" role="status">
        <p className="text-sm font-medium text-primary">Order cancelled.</p>
        <Reason text={request?.reason} />
      </div>
    );
  }
  if (status === "declined") {
    return <p className="text-sm text-body" role="status">Cancellation request declined{request?.declineReason ? `: ${request.declineReason}` : "."} Your order is still on its way.</p>;
  }

  return null;
}

/** Where the money of a cancelled paid Order is (owner's request, 2026-12-13): pending, refunded, or delayed while the team retries. */
export function CancellationRefundLine({ refund }: { refund: CancellationRefundStatus | null }) {
  if (!refund) return null;
  const text = refund.state === "refunded" ? `Refunded ${formatPeso(refund.amountInCentavos)}`
    : refund.state === "delayed" ? `Refund of ${formatPeso(refund.amountInCentavos)} delayed. We're on it and will email you.`
      : `Refund pending: our team will send ${formatPeso(refund.amountInCentavos)} back to you.`;
  const proof = refund.state === "refunded" && refund.hasProof && refund.refundId;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-body" role="status" aria-label="Refund">{text}</p>
      {refund.state === "refunded" && refund.reference ? <p className="text-sm text-body">Reference number: <span className="font-medium text-ink">{refund.reference}</span></p> : null}
      {proof ? (
        <a className="text-sm font-medium text-primary underline underline-offset-4" href={`/api/refunds/${encodeURIComponent(refund.refundId!)}/proof`} rel="noreferrer" target="_blank">
          View transfer screenshot
        </a>
      ) : null}
    </div>
  );
}
