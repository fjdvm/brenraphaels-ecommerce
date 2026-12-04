import { redirect } from "next/navigation";
import { Suspense } from "react";

import { CheckoutView } from "@/components/features/orders/checkout";
import { CheckoutSkeleton } from "@/components/features/orders/checkout-skeleton";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { getDatabase } from "@/lib/db";
import { loadFreeDeliveryThreshold } from "@/lib/orders/free-delivery-threshold";
import { fetchPaymentAvailability } from "@/lib/orders/payment-availability";
import { createCartStore } from "@/lib/orders/cart";
import { onlySizes, parseSizesParam, sizesParam } from "@/lib/orders/cart-selection";
import { discountedLine, describeDiscount, loadDiscountRule, ruleDiscount } from "@/lib/senior-pwd/discount-rule";
import { discountUsedThisPeriod, latestVerification } from "@/lib/senior-pwd/store";
import { capSeniorPwdDiscount } from "@/lib/senior-pwd/id-number";
import { lalamoveConfig } from "@/lib/couriers/lalamove";
import { xenditConfig } from "@/lib/payments/xendit";

export const dynamic = "force-dynamic";

async function CheckoutPageContent({ searchParams }: { searchParams: PageProps<"/checkout">["searchParams"] }) {
  const customer = await requireCustomer();
  // The Cart page can send only the lines the Customer ticked; the rest stay in the Cart.
  const sizeIds = parseSizesParam((await searchParams)[sizesParam]);
  const [wholeCart, availability] = await Promise.all([createCartStore(getDatabase()).get(customer.userId), fetchPaymentAvailability()]);
  const cart = onlySizes(wholeCart, sizeIds);
  // A stale selection (lines removed since) goes back to the Cart rather than checking out nothing.
  if (sizeIds && cart.lines.length === 0 && wholeCart.lines.length > 0) redirect("/cart");
  const latest = await latestVerification(getDatabase(), customer.userId);
  const verification = latest?.status === "approved" ? latest : null;
  // A verified Customer gets the CREOMS discount automatically, so show what it takes off this Cart, held to what the ID
  // has left of its limit: an online Order is charged this amount at once.
  const rule = verification ? await loadDiscountRule() : null;
  const line = rule ? discountedLine(cart.lines) : undefined;
  const used = verification && rule && line ? await discountUsedThisPeriod(getDatabase(), verification.id, rule.per) : 0;
  const seniorPwdDiscount = rule && line
    ? { label: describeDiscount(rule), discountInCentavos: capSeniorPwdDiscount(ruleDiscount(rule, line.priceInCentavos), used, rule).discountInCentavos }
    : null;
  return <CheckoutView liveQuotes={lalamoveConfig() !== null} onlinePayments={xenditConfig() !== null} availability={availability} seniorPwdDiscount={seniorPwdDiscount} seniorPwdPending={latest?.status === "pending"} cart={cart} sizeIds={sizeIds} addresses={customer.addresses} freeDeliveryThresholdInCentavos={await loadFreeDeliveryThreshold()} />;
}

export default function CheckoutPage({ searchParams }: PageProps<"/checkout">) {
  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <CheckoutPageContent searchParams={searchParams} />
    </Suspense>
  );
}
