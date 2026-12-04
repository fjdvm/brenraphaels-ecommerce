"use client";

import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";

import { CountBadge } from "@/components/shared/count-badge";
import {
  readCustomerCartCount,
  seedCustomerCartCount,
  subscribeToCustomerCartCount,
} from "@/lib/orders/customer-cart-count";
import { readVisitorCart, subscribeToVisitorCart } from "@/lib/orders/visitor-cart";

const visitorCartCount = () => readVisitorCart().reduce((count, line) => count + line.quantity, 0);
const noCount = () => 0;
const noCustomerCount = () => undefined;

/** The cart icon: a link to the Cart, badged with how many units are in it. */
export function CartLink({
  className,
  size,
  customerCount,
}: {
  className?: string;
  size?: number;
  /** The signed-in Customer's count as the server rendered it; leave it out to count the browser's Visitor Cart. */
  customerCount?: number;
}) {
  const visitorCount = useSyncExternalStore(subscribeToVisitorCart, visitorCartCount, noCount);
  const liveCustomerCount = useSyncExternalStore(subscribeToCustomerCartCount, readCustomerCartCount, noCustomerCount);

  useEffect(() => {
    if (customerCount !== undefined) seedCustomerCartCount(customerCount);
  }, [customerCount]);

  const count = customerCount === undefined ? visitorCount : (liveCustomerCount ?? customerCount);

  return (
    <Link
      href="/cart"
      aria-label={count > 0 ? `Cart, ${count} ${count === 1 ? "item" : "items"}` : "Cart"}
      className={className}
    >
      <span className="relative flex">
        <ShoppingCart size={size} />
        <CountBadge count={count} />
      </span>
    </Link>
  );
}
