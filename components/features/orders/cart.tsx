"use client";

import { ArrowRight, Minus, Plus, ShoppingCart, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";

import { getPersistedCart, removeCartLine, updateCartLine } from "@/app/(site)/cart/actions";
import { Breadcrumb } from "@/components/shared/breadcrumb";
import { Button } from "@/components/ui/button";
import { PageHeading } from "@/components/ui/page-heading";
import { CartThumbnail } from "@/components/features/orders/cart-thumbnail";
import { CartSkeleton } from "@/components/features/orders/cart-skeleton";
import { formatPeso } from "@/lib/catalog/currency";
import {
  readVisitorCart,
  writeVisitorCart,
} from "@/lib/orders/visitor-cart";
import type { Cart, CartLine } from "@/lib/orders/cart";
import { checkoutHref } from "@/lib/orders/cart-selection";
import { setCustomerCartCount } from "@/lib/orders/customer-cart-count";
import { trackLoading } from "@/lib/loading-bar/store";
import { COD_ENABLED } from "@/lib/orders/cod";

type DisplayLine = Pick<CartLine, "id" | "sizeId" | "productSlug" | "productName" | "sizeLabel" | "imageUrl" | "priceInCentavos" | "quantity" | "available" | "left" | "blockedReason">;

/** The signed-out Visitor's local Cart, each line held to the shop's Cart limit (the server holds it again when they sign in). */
function visitorCart(quantityLimit: number): Cart {
  const lines = readVisitorCart().map((line) => ({ ...line, quantity: Math.min(line.quantity, quantityLimit), imageUrl: line.imageUrl ?? null, id: line.sizeId, available: true, left: null }));
  return {
    lines,
    subtotalInCentavos: lines.reduce((subtotal, line) => subtotal + line.priceInCentavos * line.quantity, 0),
  };
}

/** How long the Cart waits after the last + / − on a line before saving it, so quick clicks send one save. */
export const cartSaveDelayMs = 300;

const unitsIn = (cart: Cart) => cart.lines.reduce((count, line) => count + line.quantity, 0);

/** A quantity the Customer chose that the server has not confirmed yet; null means removed. */
type LocalChange = { quantity: number | null; version: number };

export function CartView({ customerHasCart, initialCart, quantityLimit }: { customerHasCart: boolean; initialCart: Cart; quantityLimit: number }) {
  const router = useRouter();
  const [cart, setCart] = useState<Cart>(initialCart);
  const [ready, setReady] = useState(customerHasCart);
  const [message, setMessage] = useState<string>();
  // Ticks the Customer changed, by Size. Untouched lines are ticked when they can be ordered, so new lines start ticked.
  const [choices, setChoices] = useState<ReadonlyMap<number, boolean>>(new Map());
  // A Customer's Cart changes on screen at once; the server's copy and the unsaved changes are kept apart.
  const confirmed = useRef(initialCart);
  const localChanges = useRef(new Map<number, LocalChange>());
  const saveTimers = useRef(new Map<number, { timer: number; save: () => Promise<void> }>());
  const saving = useRef(new Set<Promise<void>>());

  /** The server's Cart with the Customer's unsaved changes on top: what the page and the badge show. */
  const showCart = useCallback(() => {
    const lines = confirmed.current.lines.flatMap((line) => {
      const change = localChanges.current.get(line.id);
      if (!change) return [line];
      return change.quantity === null ? [] : [{ ...line, quantity: change.quantity }];
    });
    const shown = { lines, subtotalInCentavos: lines.reduce((subtotal, line) => subtotal + line.priceInCentavos * line.quantity, 0) };
    setCart(shown);
    setCustomerCartCount(unitsIn(shown));
  }, []);

  useEffect(() => {
    if (!customerHasCart) {
      const timer = window.setTimeout(() => {
        setCart(visitorCart(quantityLimit));
        setReady(true);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    // The page arrives with the Cart already read; only a sign-in merge changes it behind our back.
    const loadCart = () => {
      void getPersistedCart().then((next) => {
        confirmed.current = next;
        showCart();
      }).catch(() => undefined);
    };
    window.addEventListener("cart-merged", loadCart);
    return () => window.removeEventListener("cart-merged", loadCart);
  }, [customerHasCart, quantityLimit, showCart]);

  /** Sends every waiting save now and resolves once all saves have landed. */
  const flushSaves = useCallback(async () => {
    for (const [lineId, { timer, save }] of saveTimers.current) {
      window.clearTimeout(timer);
      saveTimers.current.delete(lineId);
      void save();
    }
    await Promise.all(saving.current);
  }, []);

  // Leaving the page mid-wait still saves the last quantity.
  useEffect(() => () => { void flushSaves(); }, [flushSaves]);

  function saveLine(lineId: number, change: LocalChange) {
    const work = (async () => {
      try {
        confirmed.current = change.quantity === null
          ? await removeCartLine(lineId)
          : await updateCartLine(lineId, change.quantity);
      } catch {
        setMessage(change.quantity === null
          ? "We couldn't remove that Cart line. Please try again."
          : "We couldn't update that Cart line. Please try again.");
      }
      // A newer change to this line is still on its way; keep showing it.
      if (localChanges.current.get(lineId)?.version === change.version) localChanges.current.delete(lineId);
      showCart();
    })();
    saving.current.add(work);
    void work.finally(() => saving.current.delete(work));
    return work;
  }

  function changeCustomerLine(line: DisplayLine, quantity: number | null) {
    const change = { quantity, version: (localChanges.current.get(line.id)?.version ?? 0) + 1 };
    localChanges.current.set(line.id, change);
    setMessage(undefined);
    showCart();

    const waiting = saveTimers.current.get(line.id);
    if (waiting) window.clearTimeout(waiting.timer);
    saveTimers.current.delete(line.id);
    const save = () => saveLine(line.id, change);
    if (quantity === null) {
      void save();
      return;
    }
    const timer = window.setTimeout(() => {
      saveTimers.current.delete(line.id);
      void save();
    }, cartSaveDelayMs);
    saveTimers.current.set(line.id, { timer, save });
  }

  function changeQuantity(line: DisplayLine, quantity: number) {
    if (quantity < 1) return remove(line);
    const capped = Math.min(quantity, quantityLimit);
    if (customerHasCart) return changeCustomerLine(line, capped);

    const next = readVisitorCart().map((visitorLine) => (
      visitorLine.sizeId === line.sizeId ? { ...visitorLine, quantity: capped } : visitorLine
    ));
    writeVisitorCart(next);
    setCart(visitorCart(quantityLimit));
  }

  function remove(line: DisplayLine) {
    if (customerHasCart) return changeCustomerLine(line, null);

    writeVisitorCart(readVisitorCart().filter((visitorLine) => visitorLine.sizeId !== line.sizeId));
    setCart(visitorCart(quantityLimit));
  }

  /** Checkout reads the saved Cart, so a quantity still waiting to save goes first. */
  function checkout(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (saveTimers.current.size === 0 && saving.current.size === 0) return;
    event.preventDefault();
    void trackLoading(flushSaves()).then(() => router.push(href));
  }

  if (!ready) return <CartSkeleton />;

  if (cart.lines.length === 0) {
    return (
      <section className="mx-auto flex max-w-[1440px] flex-col items-center gap-6 px-5 pb-32 pt-24 text-center sm:px-10 lg:pb-40 lg:pt-[140px]">
        <span className="grid size-24 place-items-center rounded-full bg-lavender text-primary">
          <ShoppingCart aria-hidden className="size-[43px]" />
        </span>
        <h1 className="font-serif text-4xl leading-[1.2] text-primary sm:text-[54px]">Your cart is empty</h1>
        <p className="max-w-[420px] leading-relaxed tracking-wide text-body">
          Freshly made ube jam, halaya and powder are waiting for you.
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

  const itemCount = cart.lines.reduce((count, line) => count + line.quantity, 0);
  const isChosen = (line: DisplayLine) => line.available && (choices.get(line.sizeId) ?? true);
  const choosable = cart.lines.filter((line) => line.available);
  const chosen = cart.lines.filter(isChosen);
  const allChosen = choosable.length > 0 && chosen.length === choosable.length;
  const chosenCount = chosen.reduce((count, line) => count + line.quantity, 0);
  const chosenSubtotal = chosen.reduce((subtotal, line) => subtotal + line.priceInCentavos * line.quantity, 0);
  const choose = (sizeIds: number[], value: boolean) => setChoices((current) => {
    const next = new Map(current);
    for (const sizeId of sizeIds) next.set(sizeId, value);
    return next;
  });

  return (
    <section className="mx-auto flex max-w-[1440px] flex-col gap-10 px-5 pb-[100px] pt-10 sm:px-10 lg:pt-[60px]">
      <Breadcrumb crumbs={[{ label: "Home", href: "/" }, { label: "Cart" }]} />
      <PageHeading
        eyebrow="Your cart"
        title="Cart"
        aside={<p className="tracking-wide text-muted">{itemCount} {itemCount === 1 ? "item" : "items"}</p>}
      />
      <div className="flex flex-col gap-10 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-[30px] pb-4 text-xs font-medium uppercase tracking-[0.15em] text-muted">
            <label className="flex flex-1 cursor-pointer items-center gap-4">
              <input
                type="checkbox"
                className="size-5 shrink-0 accent-primary"
                checked={allChosen}
                disabled={choosable.length === 0}
                onChange={(event) => choose(choosable.map((line) => line.sizeId), event.target.checked)}
              />
              <span className="sm:hidden">Select all</span>
              <span className="hidden sm:inline">Product</span>
            </label>
            <span className="hidden w-[140px] text-center sm:inline">Quantity</span>
            <span className="hidden w-[120px] text-right sm:inline">Total</span>
          </div>
          <ul className="divide-y divide-line border-y border-line">
            {cart.lines.map((line) => {
              return (
                <li key={line.id} className="flex flex-wrap items-center gap-x-6 gap-y-4 py-7">
                  <input
                    type="checkbox"
                    aria-label={`Select ${line.productName} (${line.sizeLabel})`}
                    className="size-5 shrink-0 accent-primary"
                    checked={isChosen(line)}
                    disabled={!line.available}
                    onChange={(event) => choose([line.sizeId], event.target.checked)}
                  />
                  <CartThumbnail url={line.imageUrl} size={120} />
                  <div className="flex min-w-[140px] flex-1 flex-col items-start gap-1.5">
                    <Link
                      href={`/products/${line.productSlug}`}
                      className="font-serif text-[22px] leading-[1.3] text-ink hover:underline"
                    >
                      {line.productName}
                    </Link>
                    <p className="text-xs tracking-wide text-muted">
                      {line.sizeLabel} · {formatPeso(line.priceInCentavos)} each
                    </p>
                    {!line.available && <p className="text-sm font-medium text-warning">{line.blockedReason ?? "This Size is currently unavailable."}</p>}
                    <Button type="button" variant="link" size="link-sm" onClick={() => remove(line)}>
                      Remove
                    </Button>
                  </div>
                  <div className="flex w-[140px] justify-center">
                    <div className="flex items-center gap-2.5 rounded-full border border-line bg-white p-1">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.productName} quantity`}
                        onClick={() => changeQuantity(line, line.quantity - 1)}
                        className="grid size-8 place-items-center rounded-full text-ink transition hover:bg-lavender-soft disabled:opacity-50"
                      >
                        <Minus aria-hidden className="size-3.5" />
                      </button>
                      <span aria-label={`${line.productName} quantity`} className="min-w-4 text-center text-sm font-medium tracking-wide text-ink">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.productName} quantity`}
                        disabled={line.quantity >= quantityLimit}
                        onClick={() => changeQuantity(line, line.quantity + 1)}
                        className="grid size-8 place-items-center rounded-full text-ink transition hover:bg-lavender-soft disabled:opacity-50"
                      >
                        <Plus aria-hidden className="size-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="w-[120px] text-right tracking-wide text-ink">
                    {formatPeso(line.priceInCentavos * line.quantity)}
                  </p>
                </li>
              );
            })}
          </ul>
          <div className="pt-6">
            <Button asChild variant="link" size="link-sm">
              <Link href="/products">Continue shopping</Link>
            </Button>
          </div>
        </div>
        <aside
          aria-labelledby="order-summary-heading"
          className="flex w-full flex-col gap-6 border border-line bg-white p-8 sm:p-10 lg:w-[460px] lg:shrink-0"
        >
          <h2 id="order-summary-heading" className="font-serif text-[28px] leading-tight text-primary">Order summary</h2>
          <div className="flex items-center justify-between text-sm tracking-wide text-body">
            <span>Subtotal ({chosenCount} {chosenCount === 1 ? "item" : "items"})</span>
            <span>{formatPeso(chosenSubtotal)}</span>
          </div>
          <div className="flex items-center justify-between text-sm tracking-wide text-body">
            <span>Delivery</span>
            <span>Calculated at checkout</span>
          </div>
          <div className="flex items-center justify-between border-t border-line pt-6">
            <span className="text-sm font-medium tracking-wide text-ink">Total</span>
            <span className="font-serif text-[22px] leading-[1.3] text-primary">{formatPeso(chosenSubtotal)}</span>
          </div>
          {chosen.length > 0 ? (
            <Button asChild variant="pill" size="pill-lg" className="w-full">
              <Link
                href={checkoutHref(chosen.map((line) => line.sizeId), chosen.length === cart.lines.length)}
                onClick={(event) => checkout(event, event.currentTarget.getAttribute("href") ?? "/checkout")}
              >
                Checkout
                <ArrowRight aria-hidden className="size-5" />
              </Link>
            </Button>
          ) : (
            <>
              <Button type="button" variant="pill" size="pill-lg" className="w-full" disabled aria-describedby="cart-nothing-chosen">
                Checkout
                <ArrowRight aria-hidden className="size-5" />
              </Button>
              <p id="cart-nothing-chosen" className="text-sm tracking-wide text-warning">Select at least one item to check out.</p>
            </>
          )}
          <p className="flex items-center gap-2.5 text-xs tracking-wide text-muted">
            <Wallet aria-hidden className="size-[18px] shrink-0" />
            {COD_ENABLED ? "Pay thru Online or Cash on Delivery at the next step." : "Pay online with GCash, Maya or bank at the next step."}
          </p>
        </aside>
      </div>
      {message && <p role="status" className="font-medium text-warning">{message}</p>}
    </section>
  );
}
