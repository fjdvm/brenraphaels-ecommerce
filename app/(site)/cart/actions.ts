"use server";

import { refresh } from "next/cache";

import { currentCustomerId } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { createCartStore } from "@/lib/orders/cart";
import { z } from "zod";

const cartLineInput = z.object({
  sizeId: z.number().int().positive(),
  quantity: z.number().int().positive(),
});

const cartLineUpdateInput = z.object({
  lineId: z.number().int().positive(),
  quantity: z.number().int().positive(),
});

async function requireCustomerId() {
  const customerId = await currentCustomerId();
  if (!customerId) {
    throw new Error("Sign in and complete your details to save a Cart.");
  }
  return customerId;
}

// Add, update and remove do not re-render the page: the browser already shows the change
// (and the header count) before the action returns, so a full refresh would only slow it down.

export async function getPersistedCart() {
  return createCartStore(getDatabase()).get(await requireCustomerId());
}

/** Adds a Size and returns the Cart's new unit count, for the header badge. */
export async function addSizeToCart(sizeId: number, quantity: number) {
  const input = cartLineInput.parse({ sizeId, quantity });
  const customerId = await requireCustomerId();
  const store = createCartStore(getDatabase());
  await store.addLine(customerId, input.sizeId, input.quantity);
  return { count: await store.count(customerId) };
}

export async function updateCartLine(lineId: number, quantity: number) {
  const input = cartLineUpdateInput.parse({ lineId, quantity });
  return createCartStore(getDatabase()).updateLine(await requireCustomerId(), input.lineId, input.quantity);
}

export async function removeCartLine(lineId: number) {
  return createCartStore(getDatabase()).removeLine(
    await requireCustomerId(),
    z.number().int().positive().parse(lineId),
  );
}

/** Runs once at sign-in; re-renders the page so the header's count includes the merged lines. */
export async function mergeVisitorCart(visitorCartId: string, lines: { sizeId: number; quantity: number }[]) {
  const cart = await createCartStore(getDatabase()).mergeVisitorCart(
    await requireCustomerId(),
    z.string().min(1).max(100).parse(visitorCartId),
    z.array(cartLineInput).max(100).parse(lines),
  );
  refresh();
  return cart;
}
