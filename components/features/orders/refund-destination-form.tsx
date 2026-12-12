"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { formatPeso } from "@/lib/catalog/currency";
import { announceChange } from "@/lib/live/tab-sync";
import {
  refundMethodLabels, refundMethods, validateRefundDestination,
  type RefundDestination, type RefundDestinationValues, type RefundMethod,
} from "@/lib/returns/refund-destination";

const fieldClass = "w-full border border-line bg-white px-4 py-3 text-sm tracking-[0.35px] outline-none focus:ring-2 focus:ring-ring";
const labelClass = "text-[13px] font-medium tracking-[0.35px] text-ink";
const errorClass = "text-sm text-red-700";

/** Banks Xendit sends refunds to directly; any other bank still works, but the shop sends that refund by hand. */
const DIRECT_BANKS = ["BDO", "BPI", "Security Bank", "UnionBank"];

/**
 * Where a refund that is waiting for an account goes. Sending money is not optimistic: the button shows a spinner
 * until the server confirms, and a refusal is shown in plain words.
 */
export function RefundDestinationForm({ refundId, orderId, amountInCentavos, saved }: {
  refundId: string; orderId: number; amountInCentavos: number; saved: RefundDestination | null;
}) {
  const [values, setValues] = useState<RefundDestinationValues>({
    method: saved?.method ?? "", accountName: saved?.accountName ?? "", accountNumber: saved?.accountNumber ?? "", bankName: saved?.bankName ?? "",
  });
  const [confirmed, setConfirmed] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [sentTo, setSentTo] = useState<string>();
  const router = useRouter();
  const errors = validateRefundDestination(values);
  const set = (patch: Partial<RefundDestinationValues>) => { setValues((current) => ({ ...current, ...patch })); setConfirmed(false); };
  const amount = formatPeso(amountInCentavos);

  async function submit() {
    setShowErrors(true);
    if (Object.keys(errors).length > 0 || !confirmed) return;
    setSending(true);
    setMessage(undefined);
    try {
      const response = await fetch(`/api/refunds/${encodeURIComponent(refundId)}/destination`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, bankName: values.method === "bank-transfer" ? values.bankName : undefined, confirmed: true }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      // 409: the account was already given (maybe in another tab), so nothing is sent twice; show the refund as it is now.
      if (response.status === 409) router.refresh();
      if (!response.ok) throw new Error(body.error ?? "We couldn't save your account details. Please try again.");
      setSentTo(values.method === "bank-transfer" ? "bank account" : refundMethodLabels[values.method as RefundMethod]);
      announceChange({ kind: "refund", id: refundId });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We couldn't save your account details. Please try again.");
    } finally {
      setSending(false);
    }
  }

  if (sentTo) return <p className="text-sm text-ink" role="status">{amount} is on its way back to your {sentTo}. We&apos;ll email you once it has been sent.</p>;

  return (
    <form className="flex max-w-xl flex-col gap-4" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p className="text-sm text-ink">We&apos;re refunding {amount} for Order #{orderId}. Tell us which account to send it to.</p>
      {message ? <p className={errorClass} role="alert">{message}</p> : null}
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor="refund-method">Refund method</label>
        <select className={fieldClass} id="refund-method" onChange={(event) => set({ method: event.target.value as RefundMethod | "" })} value={values.method}>
          <option value="">Choose a method</option>
          {refundMethods.map((value) => <option key={value} value={value}>{refundMethodLabels[value]}</option>)}
        </select>
        {showErrors && errors.method ? <p className={errorClass} role="alert">{errors.method}</p> : null}
      </div>
      {values.method === "bank-transfer" ? (
        <div className="flex flex-col gap-2">
          <label className={labelClass} htmlFor="refund-bank">Bank name</label>
          <input className={fieldClass} id="refund-bank" list="refund-banks" maxLength={100} onChange={(event) => set({ bankName: event.target.value })} value={values.bankName} />
          <datalist id="refund-banks">{DIRECT_BANKS.map((bank) => <option key={bank} value={bank} />)}</datalist>
          {showErrors && errors.bankName ? <p className={errorClass} role="alert">{errors.bankName}</p> : null}
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor="refund-name">Account name</label>
        <input autoComplete="name" className={fieldClass} id="refund-name" maxLength={100} onChange={(event) => set({ accountName: event.target.value })} value={values.accountName} />
        {showErrors && errors.accountName ? <p className={errorClass} role="alert">{errors.accountName}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <label className={labelClass} htmlFor="refund-number">Account number</label>
        <input autoComplete="off" className={fieldClass} id="refund-number" inputMode="numeric" maxLength={30} onChange={(event) => set({ accountNumber: event.target.value })} value={values.accountNumber} />
        {showErrors && errors.accountNumber ? <p className={errorClass} role="alert">{errors.accountNumber}</p> : null}
      </div>
      <label className="flex items-start gap-3 text-sm text-ink">
        <input checked={confirmed} className="mt-0.5 size-4 accent-primary" onChange={(event) => setConfirmed(event.target.checked)} type="checkbox" />
        <span>I confirm these refund details are mine and correct. We cannot send a refund to the wrong account.</span>
      </label>
      {showErrors && !confirmed ? <p className={errorClass} role="alert">Confirm your refund details before sending.</p> : null}
      <Button disabled={Object.keys(errors).length > 0 || !confirmed} loading={sending} size="lg" type="submit">{sending ? "Sending…" : `Send my ${amount} refund`}</Button>
    </form>
  );
}
