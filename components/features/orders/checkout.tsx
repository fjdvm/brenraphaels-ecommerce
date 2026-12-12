"use client";

import { FEE_TO_FOLLOW_COPY } from "@/lib/orders/fee-to-follow-copy";
import { FREE_DELIVERY_CONFIRMATION_NOTICE, qualifiesForFreeDelivery } from "@/lib/orders/free-delivery";
import { ArrowRight, Check, Landmark, Loader2, MapPin, Package, Plus, Truck, Wallet } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";

import {
  addCheckoutAddress,
  placeOrder,
  quoteCheckoutDelivery,
  type CheckoutAddressState,
} from "@/app/(site)/(protected)/checkout/actions";
import { DeliveryPinMap, type Pin } from "@/components/features/orders/delivery-pin-map";
import { fetchPsgcOptions, PsgcAddressFields, type LoadOptions, type PsgcFill } from "@/components/features/address/psgc-address-fields";
import { UseMyLocation } from "@/components/features/address/use-my-location";
import {
  sanitizePostalCodeInput,
  sanitizeStreetInput,
} from "@/components/features/customer/input-sanitizers";
import { Breadcrumb } from "@/components/shared/breadcrumb";
import { CharacterCount } from "@/components/ui/character-count";
import { Button } from "@/components/ui/button";
import { CartThumbnail } from "@/components/features/orders/cart-thumbnail";
import { PageHeading } from "@/components/ui/page-heading";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPeso } from "@/lib/catalog/currency";
import { formatAddressLine } from "@/lib/address/format";
import { addressFieldMaximumLength } from "@/lib/customer/address-fields";
import type { CustomerAddress } from "@/lib/customer/visitor";
import type { Cart } from "@/lib/orders/cart";
import type { PaymentMethod } from "@/lib/orders/orders";
import { PAYMENT_LABELS } from "@/lib/orders/payment-details";
import { PAY_FIRST_NEEDS_QUOTE } from "@/lib/orders/pay-first";
import { codAllowed, COD_LIMIT_HINT, COD_LIMIT_NOTE, COD_OVER_LIMIT_MESSAGE } from "@/lib/orders/cod-limit";
import { COD_ENABLED } from "@/lib/orders/cod";
import { deliveryAreaOptions, isInDeliveryArea, isPsgcInDeliveryArea, OUTSIDE_DELIVERY_AREA_MESSAGE } from "@/lib/orders/delivery-area";
import type { LocatedAddress } from "@/lib/address/locate";
import { ALL_PAYMENT_METHODS_AVAILABLE, type PaymentAvailability } from "@/lib/orders/payment-methods";
import { useFormReady } from "@/hooks/use-form-ready";
import { useReportLoading, useTrackedTransition } from "@/hooks/use-loading-bar";

const ONLINE_PREPAID = [
  { method: "gcash", icon: Wallet, logo: "/images/payment-methods/gcash.png", description: "You'll be redirected to Xendit's secure page to pay with GCash." },
  { method: "maya", icon: Wallet, logo: "/images/payment-methods/maya.png", description: "You'll be redirected to Xendit's secure page to pay with Maya." },
  // Many banks pay through Xendit, so bank transfer shows a bank rather than one brand.
  { method: "bank-transfer", icon: Landmark, logo: null, description: "You'll be redirected to Xendit's secure page to pay by bank or card." },
] as const;

/** The add-address dialog offers only the delivery area: NCR, and Rizal in CALABARZON. */
const loadDeliveryAreaOptions: LoadOptions = async (query) => deliveryAreaOptions(query, await fetchPsgcOptions(query));

type QuoteState = { state: "idle" } | { state: "loading" } | { state: "ok"; priceInCentavos: number } | { state: "failed"; message: string };

/** A cached quote is shown again only while Lalamove still honours it, with this much to spare. */
const QUOTE_MARGIN_MS = 30_000;

/** One quote per Address, pin (to the 6 decimals the server keeps) and Cart lines. */
const quoteKey = (addressId: number, pin: Pin, sizeIds?: number[]) =>
  `${addressId}|${pin.lat.toFixed(6)},${pin.lng.toFixed(6)}|${sizeIds?.join(",") ?? "all"}`;


const initialAddressState: CheckoutAddressState = {};

export function CheckoutView({
  cart: liveCart,
  sizeIds,
  addresses,
  freeDeliveryThresholdInCentavos = null,
  availability = ALL_PAYMENT_METHODS_AVAILABLE,
  liveQuotes = false,
  onlinePayments = false,
  codEnabled = COD_ENABLED,
}: {
  cart: Cart;
  /** The Cart lines (by Size) the Customer chose to check out; absent for the whole Cart. */
  sizeIds?: number[];
  addresses: CustomerAddress[];
  /** Where each prepaid method is paid, as the shop set it. */
  /** The shop's current Free delivery threshold; null when it could not be read, so no promise is made. */
  freeDeliveryThresholdInCentavos?: number | null;
  /** Which payment methods the shop has on right now; an off method cannot be chosen. */
  availability?: PaymentAvailability;
  /** Lalamove is set up: the Customer drops a pin and sees the live delivery fee. */
  liveQuotes?: boolean;
  /** Xendit is set up: prepaid Orders are paid online instead of by uploading a proof. */
  onlinePayments?: boolean;
  /** Cash on Delivery is offered (on again since the owner's decision of 2026-12-08). */
  codEnabled?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTrackedTransition();
  // Placing the Order empties the Cart, and the action's refresh would swap the checkout for "Your cart is empty"
  // while the browser is still leaving. From the confirm on, the page keeps the Cart it had and shows Redirecting.
  const [leaving, setLeaving] = useState<{ cart: Cart; payFirst: boolean; url?: string } | null>(null);
  const cart = leaving?.cart ?? liveCart;
  // Back from Xendit can restore this page from the browser's cache: show the live page again, not the old screen.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setLeaving(null); };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  const [message, setMessage] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  // Delivery is automatic: the Customer is not asked how to get the Order.
  const fulfillmentMethod = "delivery" as const;
  const [chosenPayment, setPaymentMethod] = useState<PaymentMethod>(codEnabled ? "cash-on-delivery" : "gcash");
  // Cash on Delivery is only for items of ₱1,000 or less; the server judges the same amount.
  const codOk = codEnabled && codAllowed(cart.subtotalInCentavos);
  const usable = (method: PaymentMethod) => method === "cash-on-delivery" ? codOk : availability[method];
  // A method that can't be used (switched off by the shop, or COD over the limit) falls back to COD, then to the first online method.
  const fallbackPayment = codOk ? "cash-on-delivery" : ONLINE_PREPAID.map(({ method }) => method).find((method) => availability[method]);
  const resolvedPayment: PaymentMethod | undefined = usable(chosenPayment) ? chosenPayment : fallbackPayment;
  const noPaymentMethod = resolvedPayment === undefined;
  const paymentMethod: PaymentMethod = resolvedPayment ?? "gcash";
  // Pay first: an online method skips the shop's confirmation and goes straight to Xendit.
  const payFirst = onlinePayments && paymentMethod !== "cash-on-delivery";
  // The shop delivers only within NCR and Rizal: an Address outside it is never chosen for the Customer.
  const [addressId, setAddressId] = useState<number | undefined>(
    addresses.find((address) => address.isDefault && isInDeliveryArea(address))?.id ?? addresses.find((address) => isInDeliveryArea(address))?.id,
  );

  const [pin, setPin] = useState<Pin | null>(null);
  const [quote, setQuote] = useState<QuoteState>({ state: "idle" });
  const quoteRequest = useRef(0);
  // Quotes already fetched on this visit: switching back to an Address shows its fee at once, without asking Lalamove again.
  const quoteCache = useRef(new Map<string, { priceInCentavos: number; expiresAt: number }>());

  // Judged on the subtotal, exactly as on the server.
  const freeDelivery = fulfillmentMethod === "delivery"
    && qualifiesForFreeDelivery(cart.subtotalInCentavos, freeDeliveryThresholdInCentavos);
  const quotedFee = !freeDelivery && quote.state === "ok" ? quote.priceInCentavos : null;
  const feeUnknown = fulfillmentMethod === "delivery" && !freeDelivery && quotedFee === null;
  const total = cart.subtotalInCentavos + (quotedFee ?? 0);

  // Each pin move or Address change is a user action that asks for one new quote; a slower older answer is ignored.
  const requestQuote = useCallback((nextPin: Pin, nextAddressId: number | undefined) => {
    if (!liveQuotes || !nextAddressId) return;
    const request = ++quoteRequest.current;
    const key = quoteKey(nextAddressId, nextPin, sizeIds);
    const cached = quoteCache.current.get(key);
    if (cached && cached.expiresAt - QUOTE_MARGIN_MS > Date.now()) {
      setQuote({ state: "ok", priceInCentavos: cached.priceInCentavos });
      return;
    }
    setQuote({ state: "loading" });
    quoteCheckoutDelivery({ addressId: nextAddressId, pin: nextPin, ...(sizeIds ? { sizeIds } : {}) })
      .then((result) => {
        if (result.ok) quoteCache.current.set(key, { priceInCentavos: result.priceInCentavos, expiresAt: Date.parse(result.expiresAt) });
        if (request !== quoteRequest.current) return;
        setQuote(result.ok ? { state: "ok", priceInCentavos: result.priceInCentavos } : { state: "failed", message: result.message });
      })
      .catch(() => { if (request === quoteRequest.current) setQuote({ state: "failed", message: "We couldn't get a delivery quote. The shop will confirm your delivery fee." }); });
  }, [liveQuotes, sizeIds]);
  const onPinChange = useCallback((next: Pin) => { setPin(next); requestQuote(next, addressId); }, [addressId, requestQuote]);
  const onAddressIdChange = useCallback((id: number) => { setAddressId(id); if (pin) requestQuote(pin, id); }, [pin, requestQuote]);

  function submitOrder() {
    setMessage(undefined);
    setLeaving({ cart: liveCart, payFirst });
    setConfirming(false);
    startTransition(async () => {
      try {
        const { orderId, invoiceUrl } = await placeOrder({
          fulfillmentMethod,
          paymentMethod,
          addressId,
          ...(liveQuotes && pin ? { pin } : {}),
          ...(sizeIds ? { sizeIds } : {}),
        });
        // Xendit's page is another site; the spinner stays until the browser leaves.
        if (invoiceUrl) {
          setLeaving((current) => current && { ...current, url: invoiceUrl });
          window.location.assign(invoiceUrl);
        } else router.push(`/checkout/placed/${orderId}`);
      } catch (error) {
        setLeaving(null);
        setConfirming(false);
        setMessage(error instanceof Error ? error.message : "We couldn't place your Order. Please try again.");
      }
    });
  }

  const selectedAddress = addresses.find((address) => address.id === addressId);
  const outsideArea = selectedAddress !== undefined && !isInDeliveryArea(selectedAddress);
  // Free delivery needs only the pin: it never waits on a Lalamove quote it doesn't use.
  const deliveryBlockedReason = fulfillmentMethod !== "delivery" ? undefined
    : !addressId ? "Choose an Address in our delivery area to continue."
    : outsideArea ? OUTSIDE_DELIVERY_AREA_MESSAGE
    : liveQuotes && !pin ? "Drop your pin on the map to continue."
    : liveQuotes && !freeDelivery && quote.state === "loading" ? "Getting your delivery fee…"
    : undefined;
  const deliveryBlocked = deliveryBlockedReason !== undefined;
  // Paying first needs the final total now: without a fee, only Cash on Delivery can go ahead.
  const payBlocked = payFirst && feeUnknown;
  const feeNotice = quotedFee !== null
    ? payFirst ? "Live Lalamove fee for your pin." : "Live Lalamove fee for your pin. The shop confirms your Order before anything is charged."
    : freeDelivery ? (payFirst ? "Free delivery on this Order." : FREE_DELIVERY_CONFIRMATION_NOTICE)
    : payBlocked && pin && quote.state !== "loading" ? PAY_FIRST_NEEDS_QUOTE
    : quote.state === "failed" ? quote.message : FEE_TO_FOLLOW_COPY;
  const submitLabel = payFirst ? `Pay ${feeUnknown ? "" : formatPeso(total)}`.trim() : "Place order";
  const feeText = freeDelivery ? "Delivery: Free"
    : quotedFee !== null ? formatPeso(quotedFee)
    : quote.state === "loading" ? "Getting a quote…"
    : liveQuotes && !pin ? "Drop your pin" : "To be confirmed";

  if (cart.lines.length === 0) {
    return (
      <section className="mx-auto flex max-w-[1440px] flex-col items-center gap-6 px-5 pb-32 pt-24 text-center sm:px-10 lg:pt-[140px]">
        <h1 className="font-serif text-4xl leading-[1.2] text-primary sm:text-[54px]">Your cart is empty</h1>
        <p className="max-w-[420px] leading-relaxed tracking-wide text-body">
          Add something from our shop before checking out.
        </p>
        <Button asChild variant="pill" size="pill-lg">
          <Link href="/products">
            Shop our products
            <ArrowRight aria-hidden className="size-5" />
          </Link>
        </Button>
      </section>
    );
  }

  return (
    <section className="mx-auto flex max-w-[1440px] flex-col gap-10 px-5 pb-[100px] pt-10 sm:px-10 lg:pt-[60px]">
      <Breadcrumb crumbs={[{ label: "Home", href: "/" }, { label: "Cart", href: "/cart" }, { label: "Checkout" }]} />
      <PageHeading eyebrow="Almost there" title="Checkout" aside={<CheckoutSteps />} />
      <div className="flex flex-col gap-10 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {fulfillmentMethod === "delivery" ? (
            <DeliveryAddressChoice addresses={addresses} addressId={addressId} onAddressIdChange={onAddressIdChange}>
              {/* Always there, so a Customer can choose their location even before an Address in the delivery area is picked. */}
              {liveQuotes ? (
                <DeliveryPinMap
                  pin={pin}
                  onPinChange={onPinChange}
                  searchText={selectedAddress ? `${selectedAddress.barangay}, ${selectedAddress.city}, ${selectedAddress.province}, Philippines` : undefined}
                />
              ) : null}
            </DeliveryAddressChoice>
          ) : null}
          <Panel title="Payment method">
            <fieldset className="flex flex-col border border-line bg-white" data-testid="payment-options">
              <legend className="sr-only">Payment method</legend>
              {ONLINE_PREPAID.map(({ method, icon, logo, description }) => (
                <PaymentRow
                  logo={logo}
                  checked={paymentMethod === method}
                  description={description}
                  disabled={!availability[method]}
                  icon={icon}
                  key={method}
                  label={PAYMENT_LABELS[method]}
                  onChange={() => setPaymentMethod(method)}
                  value={method}
                />
              ))}
              {codEnabled ? (
                <PaymentRow
                  checked={paymentMethod === "cash-on-delivery"}
                  description="Pay cash when your Order is delivered."
                  disabled={!codOk}
                  disabledText={COD_LIMIT_HINT}
                  icon={Package}
                  label="Cash on Delivery"
                  onChange={() => setPaymentMethod("cash-on-delivery")}
                  value="cash-on-delivery"
                >
                  <div className="flex flex-col gap-3 text-left" data-testid="cod-note">
                    <p>{COD_LIMIT_NOTE}</p>
                    <p>Please prepare the exact amount for COD and ensure your contact details are correct, as our team may reach out for order confirmation before processing. Thank you!</p>
                  </div>
                </PaymentRow>
              ) : null}
            </fieldset>
            {codEnabled && !codOk ? <p className="text-sm tracking-[0.35px] text-warning" data-testid="cod-over-limit-note">{COD_OVER_LIMIT_MESSAGE}</p> : null}
            {noPaymentMethod ? <p className="text-sm font-medium tracking-[0.35px] text-warning" data-testid="no-payment-method-note">Online payment can&apos;t be used right now. Please try again shortly.</p> : null}
            {payFirst ? <p className="text-sm tracking-[0.35px] text-body" data-testid="pay-first-note">You&apos;ll go to Xendit&apos;s secure page to pay. Once paid, your Order goes straight to the shop and we email your receipt.</p> : null}
            {paymentMethod !== "cash-on-delivery" && !onlinePayments ? <p className="text-sm tracking-[0.35px] text-body" data-testid="pending-confirmation-note">Your Order will show Pending Confirmation. Once the shop confirms it, we show where to pay.</p> : null}
          </Panel>
        </div>
        <aside
          aria-labelledby="checkout-summary-heading"
          className="flex w-full flex-col gap-[22px] border border-line bg-white p-8 sm:p-10 lg:w-[460px] lg:shrink-0"
        >
          <h2 id="checkout-summary-heading" className="font-serif text-[28px] leading-tight text-primary">Order summary</h2>
          <ul className="flex flex-col gap-4">
            {cart.lines.map((line) => (
              <li key={line.id} className="flex items-center gap-4 tracking-wide">
                <CartThumbnail url={line.imageUrl} size={64} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-normal">
                  <p className="text-sm font-medium text-ink">{line.productName}</p>
                  <p className="text-xs text-muted">{line.sizeLabel} × {line.quantity}</p>
                  {!line.available && <p className="text-xs font-medium text-warning">{line.blockedReason ?? "This Size is currently unavailable."}</p>}
                </div>
                <p className="text-sm font-medium text-ink">{formatPeso(line.priceInCentavos * line.quantity)}</p>
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between border-t border-line pt-[22px] text-sm tracking-wide text-body">
            <span>Subtotal</span>
            <span>{formatPeso(cart.subtotalInCentavos)}</span>
          </div>
          <div className="flex items-center justify-between text-sm tracking-wide text-body">
            <span>{fulfillmentMethod === "delivery" ? "Delivery" : "Pickup"}</span>
            {fulfillmentMethod === "delivery" ? <span className={freeDelivery ? "text-success" : quotedFee === null ? "text-warning" : undefined}>{feeText}</span> : <span>Free</span>}
          </div>
          <div className="flex items-center justify-between border-t border-line pt-[22px]">
            <span className="text-sm font-medium tracking-wide text-ink">Total</span>
            <span className="font-serif text-[22px] leading-[1.3] text-primary">
              {formatPeso(total)}{feeUnknown ? " + delivery" : ""}
            </span>
          </div>
          {fulfillmentMethod === "delivery" ? (
            <p className="flex items-start gap-2.5 bg-warning-soft p-4 text-xs leading-normal tracking-wide text-ink">
              <Truck aria-hidden className="size-[18px] shrink-0 text-warning" />
              {feeNotice}
            </p>
          ) : null}
          {message && <p role="alert" className="text-sm font-medium text-warning">{message}</p>}
          <Button
            className="w-full"
            disabled={isPending || cart.lines.some((line) => !line.available) || deliveryBlocked || payBlocked || noPaymentMethod}
            onClick={() => setConfirming(true)}
            size="pill-lg"
            type="button"
            variant="pill"
          >
            {submitLabel}
            <ArrowRight aria-hidden className="size-5" />
          </Button>
          {deliveryBlockedReason ? <p className="text-xs tracking-wide text-warning" data-testid="submit-blocked-reason">{deliveryBlockedReason}</p> : null}
          <Button asChild variant="link" size="link-sm" className="self-start">
            <Link href="/cart">Edit cart</Link>
          </Button>
          <p className="text-xs tracking-wide text-muted">{payFirst ? "After you pay, you can ask to cancel until we start packing." : "You can cancel your order until the shop confirms it."}</p>
        </aside>
      </div>
      <Dialog open={confirming} onOpenChange={(open) => { if (!isPending) setConfirming(open); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogTitle className="font-serif text-3xl leading-tight text-primary">{payFirst ? "Check and pay" : "Confirm your order"}</DialogTitle>
          <DialogDescription className="mt-2 text-body">{payFirst ? "Please check everything below, then pay on Xendit's secure page." : "Please check everything below, then confirm to place your order."}</DialogDescription>
          <ul className="mt-6 flex flex-col gap-4">
            {cart.lines.map((line) => (
              <li key={line.id} className="flex items-center gap-4 tracking-wide">
                <CartThumbnail url={line.imageUrl} size={64} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-normal">
                  <p className="text-sm font-medium text-ink">{line.productName}</p>
                  <p className="text-xs text-muted">{line.sizeLabel} × {line.quantity}</p>
                </div>
                <p className="text-sm font-medium text-ink">{formatPeso(line.priceInCentavos * line.quantity)}</p>
              </li>
            ))}
          </ul>
          <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 border-t border-line pt-6 text-sm tracking-wide">
            <dt className="text-muted">{fulfillmentMethod === "delivery" ? "Delivery to" : "Pickup at"}</dt>
            <dd className="text-right text-ink">
              {fulfillmentMethod === "delivery" && selectedAddress
                ? formatAddressLine(selectedAddress)
                : "Antipolo store"}
            </dd>
            <dt className="text-muted">Payment</dt>
            <dd className="text-right text-ink">{PAYMENT_LABELS[paymentMethod]}</dd>
            <dt className="text-muted">Subtotal</dt>
            <dd className="text-right text-ink">{formatPeso(cart.subtotalInCentavos)}</dd>
            {fulfillmentMethod === "delivery" ? (
              <>
                <dt className="text-muted">Delivery</dt>
                <dd className={freeDelivery ? "text-right text-success" : "text-right text-ink"}>{feeText}</dd>
              </>
            ) : null}
            <dt className="font-medium text-ink">Total</dt>
            <dd className="text-right font-serif text-[22px] leading-[1.3] text-primary">
              {formatPeso(total)}{feeUnknown ? " + delivery" : ""}
            </dd>
          </dl>
          {fulfillmentMethod === "delivery" ? (
            <p className="mt-4 text-xs leading-normal tracking-wide text-body">{feeNotice}</p>
          ) : null}
          <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button type="button" variant="pill-outline" size="pill-sm" disabled={isPending} onClick={() => setConfirming(false)}>
              Back to edit
            </Button>
            <Button type="button" variant="pill" size="pill-sm" disabled={isPending || payBlocked} onClick={submitOrder}>
              {isPending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              {isPending ? (payFirst ? "Opening Xendit…" : "Placing Order…") : payFirst ? submitLabel : "Confirm order"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {/* Over the checkout, not instead of it: nothing on the page is taken down while the browser leaves. */}
      {leaving ? <LeavingCheckout payFirst={leaving.payFirst} url={leaving.url} /> : null}
    </section>
  );
}

/** The only thing on screen between confirming and Xendit's page (or the placed page): never the empty Cart or an error. */
function LeavingCheckout({ payFirst, url }: { payFirst: boolean; url?: string }) {
  return (
    <div role="status" aria-live="polite" data-testid="leaving-checkout" className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-5 bg-surface px-5 text-center">
      <Loader2 aria-hidden className="size-10 animate-spin text-primary" />
      <h1 className="font-serif text-3xl leading-[1.2] text-primary sm:text-4xl">
        {payFirst ? "Redirecting you to secure payment…" : "Placing your Order…"}
      </h1>
      <p className="max-w-[420px] leading-relaxed tracking-wide text-body">
        {payFirst ? "Taking you to Xendit's secure page to pay. Please don't close this page." : "Please don't close this page."}
      </p>
      {url ? (
        <Button asChild variant="link" size="link-sm">
          <a href={url}>Not moving? Open the payment page</a>
        </Button>
      ) : null}
    </div>
  );
}

/** Where the Customer is in the buying journey; checkout is always step two. */
function CheckoutSteps() {
  const dot = "grid size-7 place-items-center rounded-full text-[13px] font-medium";
  return (
    <ol className="flex items-center gap-3 text-sm font-medium tracking-wide" aria-label="Checkout progress">
      <li className="flex items-center gap-2 text-ink">
        <span className={`${dot} bg-primary text-white`}><Check aria-hidden className="size-3.5" /></span>
        Cart
      </li>
      <li aria-hidden className="hidden h-px w-10 bg-line sm:block" />
      <li aria-current="step" className="flex items-center gap-2 text-ink">
        <span className={`${dot} bg-primary text-white`}>2</span>
        Details &amp; payment
      </li>
      <li aria-hidden className="hidden h-px w-10 bg-line sm:block" />
      <li className="hidden items-center gap-2 text-muted sm:flex">
        <span className={`${dot} bg-surface-container-low text-muted`}>3</span>
        Confirmation
      </li>
    </ol>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 border border-line bg-white p-8 sm:p-10">
      <div className="flex flex-wrap items-center justify-between gap-x-[30px] gap-y-3">
        <h2 className="font-serif text-[22px] leading-[1.3] text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </div>
  );
}

const optionClass = (checked: boolean) =>
  `flex cursor-pointer items-start gap-4 px-6 py-5 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary ${
    checked ? "border-2 border-primary bg-lavender-soft" : "border border-line bg-white hover:border-primary"
  }`;

function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={`mt-px size-5 shrink-0 rounded-full bg-white ${checked ? "border-[6px] border-primary" : "border-[1.5px] border-line"}`}
    />
  );
}

/** One row of the payment list; the chosen row opens to say where the Customer pays. */
function PaymentRow({ checked, children, description, disabled = false, disabledText = "Unavailable right now. Choose another payment method.", icon: Icon, label, logo = null, onChange, value }: { checked: boolean; children?: ReactNode; description: string; disabled?: boolean; disabledText?: string; icon: typeof Truck; label: string; logo?: string | null; onChange: () => void; value: string }) {
  return (
    <div className="border-b border-line last:border-b-0">
      <label
        className={`flex items-center gap-4 px-6 py-4 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-primary ${
          disabled ? "cursor-not-allowed bg-surface-soft opacity-60" : checked ? "cursor-pointer bg-lavender-soft" : "cursor-pointer hover:bg-surface-soft"
        }`}
      >
        <input checked={checked} className="sr-only" disabled={disabled} name="payment" onChange={onChange} type="radio" value={value} />
        <RadioDot checked={checked} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-normal tracking-wide">
          <span className="text-sm font-medium text-ink">{label}</span>
          {disabled ? <span className="text-xs text-body">{disabledText}</span> : null}
        </span>
        {logo ? (
          // The brand's own mark, shown at 28 px from a 64 px image so it stays sharp; the name beside it is what screen readers read.
          // eslint-disable-next-line @next/next/no-img-element
          <img alt="" className="size-7 shrink-0 object-contain" data-logo={value} height={28} src={logo} width={28} />
        ) : (
          <span aria-hidden className="flex size-7 shrink-0 items-center justify-center bg-surface-soft text-ink"><Icon className="size-[18px]" /></span>
        )}
      </label>
      {checked && !disabled ? (
        <div className="border-t border-line bg-surface-soft px-6 py-5 text-center text-sm leading-normal tracking-[0.35px] text-body" data-testid={`payment-detail-${value}`}>
          {children ?? description}
        </div>
      ) : null}
    </div>
  );
}

function DeliveryAddressChoice({ addresses, addressId, onAddressIdChange, children }: { addresses: CustomerAddress[]; addressId?: number; onAddressIdChange: (id: number) => void; children?: ReactNode }) {
  return <Panel title="Delivery details" action={<AddAddressDialog onAddressAdded={onAddressIdChange} />}>
    {addresses.length === 0 ? <p className="text-sm text-warning">Add an Address before placing a Delivery Order.</p> : <fieldset className="flex flex-col gap-4">
      <legend className="sr-only">Delivery Address</legend>
      {addresses.map((address) => {
        const outside = !isInDeliveryArea(address);
        return <label className={outside ? "flex cursor-not-allowed items-start gap-4 border border-line bg-surface-soft px-6 py-5 opacity-60" : optionClass(address.id === addressId)} key={address.id}>
          <input checked={address.id === addressId} className="sr-only" disabled={outside} name="delivery-address" onChange={() => onAddressIdChange(address.id)} type="radio" value={address.id} />
          <RadioDot checked={address.id === addressId} />
          <MapPin aria-hidden className="size-[22px] shrink-0 text-ink" />
          <span className="flex min-w-0 flex-1 flex-col gap-1 leading-normal tracking-wide"><span className="text-sm font-medium text-ink">{address.label}{address.isDefault ? " · Default" : ""}</span><span className="text-xs text-body">{formatAddressLine(address)}</span>{outside ? <span className="text-xs text-warning">{OUTSIDE_DELIVERY_AREA_MESSAGE}</span> : null}</span>
        </label>;
      })}
    </fieldset>}
    {children}
  </Panel>;
}

/** Opens the add-address form; it closes and starts over once the Address is saved and chosen. */
function AddAddressDialog({ onAddressAdded }: { onAddressAdded: (id: number) => void; }) {
  const [open, setOpen] = useState(false);
  // Each opening gets a fresh form, so a saved Address never lingers in the next one.
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) setFormKey((key) => key + 1); }}>
      <DialogTrigger asChild><Button type="button" variant="link" size="link-sm"><Plus aria-hidden className="size-4" />Add an address</Button></DialogTrigger>
      <DialogContent>
        <DialogTitle className="font-serif text-3xl text-primary">Add an Address</DialogTitle>
        <DialogDescription className="mt-2 text-on-surface-variant">Save a new Address in the Philippines and use it for this Delivery Order.</DialogDescription>
        <AddAddressForm key={formKey} onAdded={(id) => { setOpen(false); onAddressAdded(id); }} />
      </DialogContent>
    </Dialog>
  );
}

function AddAddressForm({ onAdded }: { onAdded: (id: number) => void }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(addCheckoutAddress, initialAddressState);
  useReportLoading(pending);
  const [ready, readyRef] = useFormReady();
  // Each saved Address is handled once, however often the checkout re-renders.
  const handled = useRef<number | undefined>(undefined);
  const onAddedRef = useRef(onAdded);
  useEffect(() => { onAddedRef.current = onAdded; });
  useEffect(() => {
    if (!state.addressId || handled.current === state.addressId) return;
    handled.current = state.addressId;
    onAddedRef.current(state.addressId);
    router.refresh();
  }, [router, state.addressId]);
  const streetError = state.fieldErrors?.street?.[0];
  const postalError = state.fieldErrors?.postalCode?.[0];
  const [street, setStreet] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [fill, setFill] = useState<PsgcFill>();
  // Outside the delivery area nothing is filled: the Customer is told where the shop delivers instead.
  const fillFromLocation = (found: LocatedAddress) => {
    if (!found.psgc.regionCode || !isPsgcInDeliveryArea(found.psgc)) return OUTSIDE_DELIVERY_AREA_MESSAGE;
    setFill(found.psgc);
    if (found.street) setStreet(found.street);
    if (found.postalCode) setPostalCode(found.postalCode);
    return undefined;
  };
  return (
    <form action={action} className="mt-6 grid gap-4 sm:grid-cols-2" ref={readyRef}>
      <div className="sm:col-span-2"><UseMyLocation onLocated={fillFromLocation} /></div>
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-label" required>Label</Label>
        <select className="mt-1 h-11 w-full border border-input bg-white px-3" defaultValue="Home" id="checkout-label" name="label"><option>Home</option><option>Work</option><option>Other</option></select>
      </div>
      <PsgcAddressFields errors={state.fieldErrors ?? {}} fill={fill} loadOptions={loadDeliveryAreaOptions} />
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-street" required>Street address</Label>
        <Input aria-describedby={streetError ? "checkout-street-error" : undefined} aria-invalid={Boolean(streetError)} autoComplete="street-address" id="checkout-street" maxLength={addressFieldMaximumLength} name="street" onChange={(event) => setStreet(event.target.value)} onInput={sanitizeStreetInput} required value={street} />
        <CharacterCount className="mt-1" length={street.length} max={addressFieldMaximumLength} />
        {streetError ? <p className="mt-1 text-sm text-red-700" id="checkout-street-error" role="alert">{streetError}</p> : null}
      </div>
      <div>
        <Label htmlFor="postalCode-checkout" required>Postal code</Label>
        <Input aria-describedby={postalError ? "postalCode-checkout-error" : undefined} aria-invalid={Boolean(postalError)} autoComplete="postal-code" id="postalCode-checkout" inputMode="numeric" maxLength={4} name="postalCode" onChange={(event) => setPostalCode(event.target.value)} onInput={sanitizePostalCodeInput} required value={postalCode} />
        {postalError ? <p className="mt-1 text-sm text-red-700" id="postalCode-checkout-error" role="alert">{postalError}</p> : null}
      </div>
      <div className="flex flex-wrap justify-end gap-3 sm:col-span-2">
        <DialogClose asChild><Button disabled={pending} type="button" variant="outline">Cancel</Button></DialogClose>
        <Button disabled={!ready} loading={pending} type="submit">{pending ? "Adding…" : "Add Address"}</Button>
      </div>
    </form>
  );
}
