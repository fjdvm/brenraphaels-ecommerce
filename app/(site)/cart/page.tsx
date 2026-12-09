import { Suspense } from "react";

import { CartView } from "@/components/features/orders/cart";
import { CartSkeleton } from "@/components/features/orders/cart-skeleton";
import { currentVisitor } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { createCartStore, type Cart } from "@/lib/orders/cart";
import { loadCartLineQuantityLimit } from "@/lib/orders/cart-limit";

export const dynamic = "force-dynamic";

const emptyCart: Cart = { lines: [], subtotalInCentavos: 0 };

async function CartPageContent() {
  const [visitor, quantityLimit] = await Promise.all([currentVisitor(), loadCartLineQuantityLimit()]);
  const customerHasCart = visitor.state === "customer";
  const initialCart = customerHasCart
    ? await createCartStore(getDatabase(), undefined, undefined, quantityLimit).get(visitor.customer.userId)
    : emptyCart;

  return <CartView customerHasCart={customerHasCart} initialCart={initialCart} quantityLimit={quantityLimit} />;
}

export default function CartPage() {
  return (
    <Suspense fallback={<CartSkeleton />}>
      <CartPageContent />
    </Suspense>
  );
}
