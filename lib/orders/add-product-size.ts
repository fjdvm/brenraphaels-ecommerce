"use client";

import { addSizeToCart } from "@/app/(site)/cart/actions";

import { adjustCustomerCartCount, settleCustomerCartCount } from "./customer-cart-count";
import { addVisitorCartLine } from "./visitor-cart";

/**
 * Adds one Size of a Product to the Cart: the Customer's persisted Cart when
 * they have one, otherwise the signed-out Visitor's local Cart. Shared by
 * every "Add to Cart" / "Buy Now" control so they all add a line the same way.
 *
 * For a Customer the header badge moves at once and the save runs behind it;
 * the returned promise settles when the save does, and a failed save takes the
 * units back off the badge before it rejects.
 */
export async function addProductSizeToCart({
  customerHasCart,
  product,
  size,
  quantity,
  quantityLimit,
}: {
  customerHasCart: boolean;
  product: { slug: string; name: string; image?: string };
  size: { id: number; label: string; priceInCentavos: number };
  quantity: number;
  /** The shop's Cart limit, when the page read it; the server always applies it for a Customer. */
  quantityLimit?: number;
}) {
  if (customerHasCart) {
    adjustCustomerCartCount(quantity);
    try {
      await settleCustomerCartCount(addSizeToCart(size.id, quantity), ({ count }) => count);
    } catch (error) {
      adjustCustomerCartCount(-quantity);
      throw error;
    }
    return;
  }

  addVisitorCartLine({
    sizeId: size.id,
    productSlug: product.slug,
    productName: product.name,
    sizeLabel: size.label,
    imageUrl: product.image,
    priceInCentavos: size.priceInCentavos,
    quantity,
  }, quantityLimit);
}
