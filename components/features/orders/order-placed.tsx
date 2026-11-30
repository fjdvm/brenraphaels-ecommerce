import { Check } from "lucide-react";
import Link from "next/link";

import { PaymentAccountsCard } from "@/components/features/orders/payment-accounts-card";
import { PaymentProofForm } from "@/components/features/orders/payment-proof-form";
import { PayOnlineButton } from "@/components/features/orders/pay-online-button";
import type { OnlinePayments } from "@/components/features/orders/orders-browser";
import { Button } from "@/components/ui/button";
import { formatPeso } from "@/lib/catalog/currency";
import { FREE_DELIVERY_CONFIRMATION_NOTICE } from "@/lib/orders/free-delivery";
import { formatPlacedAt, needsPayment, orderAmountPaidInCentavos, paymentChannelLabel, paymentDeadline } from "@/lib/orders/order-view";
import type { Order } from "@/lib/orders/orders";
import { isPrepaid } from "@/lib/orders/payment-methods";
import { PAYMENT_LABELS } from "@/lib/orders/payment-details";
import type { PaymentAccountOption } from "@/lib/orders/payment-offer";
import { pickupReminder, type PickupInstructions } from "@/lib/pickup/instructions";

const STEPS = [
  { title: "Send the exact amount", note: "To the shop's account shown above" },
  { title: "Copy the reference number", note: "It's on your receipt" },
  { title: "Submit it below", note: "We'll confirm within 1 hour, Mon–Sat" },
] as const;

/** The screen after checkout: where to pay, the proof form once the Order can take it, and the summary. */
export function OrderPlacedView({ order, accounts, firstName, pickup = null, onlinePayments = null }: { order: Order; accounts: PaymentAccountOption[]; firstName?: string; pickup?: PickupInstructions | null; onlinePayments?: OnlinePayments }) {
  const label = PAYMENT_LABELS[order.paymentMethod];
  const prepaid = isPrepaid(order.paymentMethod);
  const total = orderAmountPaidInCentavos(order);
  const discount = order.approvedDiscountInCentavos ?? 0;
  // Pay first: an online Order paid through Xendit, or waiting for that payment.
  const online = prepaid && onlinePayments !== null && order.status !== "placed";
  const paidOnline = order.onlinePayment ?? null;
  const reminder = order.fulfillmentMethod === "pickup" ? pickupReminder(order) : null;
  const freeDelivery = order.fulfillmentMethod === "delivery" && order.freeDelivery === true;
  const feePending = order.fulfillmentMethod === "delivery" && order.deliveryFeeInCentavos === null && !freeDelivery;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-5 pb-20 pt-12 sm:px-10">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex size-[72px] items-center justify-center rounded-full bg-success-soft"><Check aria-hidden className="size-8 text-success" /></span>
        <h1 className="font-serif text-[40px] leading-[1.2] text-primary sm:text-[54px]">{online && !paidOnline ? "Almost done" : "Thank you"}{firstName ? `, ${firstName}` : ""}!</h1>
        <p className="text-base tracking-[0.35px] text-body">
          {paidOnline
            ? `We received your payment for Order #${order.id}. The shop is preparing it now, and your receipt is in your email.`
            : online
              ? `Order #${order.id} is waiting for your payment.`
              : `Order #${order.id} is placed.${prepaid ? " We will confirm it before you pay." : ` You'll pay with ${label}.`}`}
        </p>
      </div>
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <section aria-labelledby="pay-heading" className="flex flex-1 flex-col gap-5 border border-line bg-white p-6 sm:px-11 sm:py-10">
          <h2 className="font-serif text-[28px] leading-tight text-primary" id="pay-heading">{paidOnline ? "Receipt" : prepaid ? (order.status === "placed" ? `${label} · Pending Confirmation` : `Pay with ${label}`) : label}</h2>
          {paidOnline ? (
            <dl className="flex flex-col gap-3 text-sm tracking-[0.35px]" data-testid="payment-receipt">
              <div className="flex justify-between gap-4"><dt className="text-muted">Amount paid</dt><dd className="font-serif text-lg text-primary">{formatPeso(paidOnline.amountInCentavos)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Paid with</dt><dd className="text-ink">{paymentChannelLabel(paidOnline.channel)} via Xendit</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Paid on</dt><dd className="text-ink">{formatPlacedAt(paidOnline.paidAt)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-muted">Xendit reference</dt><dd className="break-all text-right text-ink">{paidOnline.invoiceId}</dd></div>
            </dl>
          ) : online && needsPayment(order) ? (
            <p className="border border-line bg-surface-soft p-4 text-sm tracking-[0.35px] text-body" data-testid="payment-not-completed">
              <span className="font-medium text-ink">Payment not completed yet. </span>If you just paid, this page updates once Xendit confirms it. Otherwise, pay before {formatPlacedAt(paymentDeadline(order))} or the Order is cancelled.
            </p>
          ) : null}
          {paidOnline ? null : prepaid ? (
            <>
              {order.status === "placed" ? (
                <p className="border border-line bg-surface-soft p-4 text-sm tracking-[0.35px] text-body" data-testid="pending-confirmation">
                  <span className="font-medium text-ink">Pending Confirmation. </span>{onlinePayments ? "We'll confirm your Order first, then a Pay now button takes you to Xendit's secure page. Nothing to pay yet." : <>We&apos;ll confirm your Order first, then show where to pay and your payment deadline. Nothing to send yet.</>}
                </p>
              ) : (
                <>
                  {needsPayment(order) && !onlinePayments ? <PaymentAccountsCard accounts={accounts} amountInCentavos={total} deadline={formatPlacedAt(paymentDeadline(order))} method={order.paymentMethod} /> : null}
                  {onlinePayments ? null : <ol className="flex flex-col gap-4">
                    {STEPS.map((step, index) => (
                      <li className="flex items-start gap-3.5" key={step.title}>
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-medium text-white">{index + 1}</span>
                        <span className="flex flex-col gap-0.5 tracking-[0.35px]"><span className="text-sm font-medium text-ink">{step.title}</span><span className="text-xs text-body">{step.note}</span></span>
                      </li>
                    ))}
                  </ol>}
                </>
              )}
              {needsPayment(order) && onlinePayments ? (
                <PayOnlineButton amountInCentavos={order.totalInCentavos ?? total} deadline={formatPlacedAt(paymentDeadline(order))} method={label} orderId={order.id} testMode={onlinePayments.testMode} />
              ) : needsPayment(order) ? (
                <PaymentProofForm accounts={accounts} showAccounts={false} amountInCentavos={total} deadline={formatPlacedAt(paymentDeadline(order))} method={order.paymentMethod} orderId={order.id} placedAt={order.createdAt} />
              ) : (
                <p className="text-sm text-body">
                  {order.status === "awaiting payment" ? "Your reference number was sent. We'll email you once it's verified." : "We'll confirm your Order first."}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-body">Pay cash when {order.fulfillmentMethod === "pickup" ? "you collect" : "we deliver"} your Order. No proof is needed.</p>
          )}
          {order.fulfillmentMethod === "pickup" && (pickup || reminder) ? (
            <section aria-labelledby="pickup-heading" className="flex flex-col gap-2 border border-line bg-surface-soft p-4 text-sm tracking-[0.35px] text-body">
              <h3 className="font-medium text-ink" id="pickup-heading">Pickup instructions</h3>
              {pickup ? (
                <>
                  <p><span className="text-muted">Address: </span>{pickup.address}</p>
                  <p><span className="text-muted">Hours: </span>{pickup.hours}</p>
                  {pickup.note ? <p>{pickup.note}</p> : null}
                </>
              ) : null}
              {reminder ? <p className="font-medium text-ink">{reminder}</p> : null}
            </section>
          ) : null}
          <Button asChild className="self-start" variant="link"><Link href="/profile/orders">{prepaid && needsPayment(order) ? "Pay later in My orders" : "View my orders"}</Link></Button>
        </section>
        <aside aria-labelledby="placed-summary" className="flex w-full flex-col gap-4 border border-line bg-white p-8 lg:w-[460px] lg:shrink-0">
          <h2 className="font-serif text-[22px] leading-tight text-primary" id="placed-summary">Order #{order.id}</h2>
          <ul className="flex flex-col gap-3">
            {order.lines.map((line) => (
              <li className="flex items-center justify-between gap-3 text-sm tracking-[0.35px]" key={`${line.productName}-${line.sizeLabel}`}>
                <span className="flex flex-col"><span className="font-medium text-ink">{line.productName}</span><span className="text-xs text-muted">{line.sizeLabel} × {line.quantity}</span></span>
                <span className="text-ink">{formatPeso(line.priceInCentavos * line.quantity)}</span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-3 border-t border-line pt-3 text-sm tracking-[0.35px]">
            {discount > 0 ? <div className="flex justify-between"><dt className="text-muted">Senior/PWD discount</dt><dd className="text-success">−{formatPeso(discount)}</dd></div> : null}
            <div className="flex justify-between"><dt className="text-muted">{order.fulfillmentMethod === "pickup" ? "Pickup" : "Delivery"}</dt><dd className="text-ink">{order.fulfillmentMethod === "pickup" ? "Free" : freeDelivery ? "Delivery: Free" : feePending ? (typeof order.lalamoveQuoteInCentavos === "number" ? `${formatPeso(order.lalamoveQuoteInCentavos)} (Lalamove quote)` : "Fee to follow") : formatPeso(order.deliveryFeeInCentavos ?? 0)}</dd></div>
            <div className="flex justify-between"><dt className="text-muted">Payment</dt><dd className="text-ink">{label}{online ? (paidOnline || order.paidAt ? " · paid" : " · not paid yet") : prepaid ? (order.paymentProof ? " · reference sent" : " · waiting for reference") : ""}</dd></div>
            {freeDelivery && order.status === "placed" ? <p className="text-xs text-warning">{FREE_DELIVERY_CONFIRMATION_NOTICE}</p> : null}
            <div className="flex justify-between border-t border-line pt-3"><dt className="text-muted">{paidOnline ? "Total paid" : "Total"}</dt><dd className="font-serif text-lg text-primary">{feePending ? (typeof order.lalamoveQuoteInCentavos === "number" ? formatPeso(total + order.lalamoveQuoteInCentavos) : `${formatPeso(total)} + delivery`) : formatPeso(total)}</dd></div>
          </dl>
        </aside>
      </div>
    </div>
  );
}
