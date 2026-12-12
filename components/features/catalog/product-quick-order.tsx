"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatPeso } from "@/lib/catalog/currency";
import { StockCount } from "./stock-count";
import { addProductSizeToCart } from "@/lib/orders/add-product-size";
import { useTrackedTransition } from "@/hooks/use-loading-bar";

type Size = { id: number; label: string; priceInCentavos: number; available: boolean; left?: number | null };
type Intent = "cart" | "buy";

/**
 * Add to Cart / Buy Now for a Product card, always at quantity 1. With more
 * than one available Size it asks which one first; with exactly one, it acts
 * immediately since there is nothing to choose.
 */
export function ProductQuickOrder({
  product,
  customerHasCart,
}: {
  product: { slug: string; name: string; image?: string; sizes: Size[] };
  customerHasCart: boolean;
}) {
  const router = useRouter();
  const availableSizes = product.sizes.filter((size) => size.available);
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<Intent>("cart");
  const [sizeId, setSizeId] = useState(availableSizes[0]?.id ?? 0);
  const [message, setMessage] = useState<string>();
  const [pending, startTransition] = useTrackedTransition();

  if (availableSizes.length === 0) return null;

  const failed = () => setMessage("We couldn't add that Size to your Cart. Please try again.");

  function commit(size: Size, action: Intent) {
    if (action === "cart") {
      // The badge and the message show on the click; the save runs behind them.
      setOpen(false);
      setMessage("Added to your Cart.");
      addProductSizeToCart({ customerHasCart, product, size, quantity: 1 }).catch(failed);
      return;
    }

    // Buy now waits for the save, so the Cart page it opens already has the line.
    setMessage(undefined);
    startTransition(async () => {
      try {
        await addProductSizeToCart({ customerHasCart, product, size, quantity: 1 });
        router.push("/cart");
      } catch {
        failed();
      }
    });
  }

  function start(action: Intent) {
    if (availableSizes.length === 1) {
      commit(availableSizes[0], action);
      return;
    }
    setIntent(action);
    setSizeId(availableSizes[0].id);
    setMessage(undefined);
    setOpen(true);
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button type="button" variant="pill-outline" size="pill-sm" onClick={() => start("cart")} disabled={pending}>
          Add to cart
        </Button>
        <Button type="button" variant="link" size="link-sm" onClick={() => start("buy")} disabled={pending}>
          Buy now
        </Button>
        {message && !open && (
          <p role="status" className="w-full text-xs font-semibold text-muted">
            {message}
          </p>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="font-serif text-2xl text-primary">Choose a Size</DialogTitle>
          <DialogDescription className="mt-1 text-on-surface-variant">{product.name}</DialogDescription>
          <div className="mt-6 grid gap-2">
            {availableSizes.map((size) => (
              <button
                key={size.id}
                type="button"
                onClick={() => setSizeId(size.id)}
                className={`flex items-center justify-between border-2 px-5 py-3.5 text-left font-medium transition ${
                  size.id === sizeId
                    ? "border-primary bg-lavender-soft text-ink"
                    : "border-line text-ink hover:border-primary"
                }`}
              >
                <span>{size.label}<StockCount left={size.left} className="ml-2" /></span>
                <span>{formatPeso(size.priceInCentavos)}</span>
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="pill"
            size="pill-lg"
            className="mt-6 w-full"
            onClick={() => {
              const size = availableSizes.find((candidate) => candidate.id === sizeId);
              if (size) commit(size, intent);
            }}
            loading={pending}
          >
            {pending ? "Adding…" : intent === "buy" ? "Buy Now" : "Add to Cart"}
          </Button>
          <DialogClose asChild>
            <Button className="mt-3 w-full" disabled={pending} size="pill-lg" type="button" variant="pill-outline">Cancel</Button>
          </DialogClose>
          {message && <p role="status" className="mt-3 text-sm font-semibold text-on-surface-variant">{message}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}
