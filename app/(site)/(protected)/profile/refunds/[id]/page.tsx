import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { RefundDestinationForm } from "@/components/features/orders/refund-destination-form";
import { PageHeading } from "@/components/ui/page-heading";
import { requireCustomer } from "@/lib/customer/current-visitor";
import { formatPeso } from "@/lib/catalog/currency";
import { getDatabase } from "@/lib/db";
import { customerRefundDestinations } from "@/lib/db/schema";
import { customerRefund } from "@/lib/refunds/customer-destination";

export const metadata: Metadata = { title: "Your refund" };

export const dynamic = "force-dynamic";

const STATUS_TEXT = {
  pending: "is on its way back to you.",
  succeeded: "has been sent.",
  "manual-done": "has been sent.",
  failed: "is with our team; we'll be in touch.",
} as const;

/** Only the Customer's own refund; anything else is not found. */
async function RefundContent({ params }: { params: PageProps<"/profile/refunds/[id]">["params"] }) {
  const { id } = await params;
  const customer = await requireCustomer();
  const db = getDatabase();
  const refund = await customerRefund({ db }, customer.userId, id);
  if (!refund) notFound();
  if (refund.status !== "waiting-destination") {
    return <p className="text-sm text-ink">Your {formatPeso(refund.amountInCentavos)} refund for Order #{refund.orderId} {STATUS_TEXT[refund.status]}</p>;
  }
  const [saved] = await db.select().from(customerRefundDestinations).where(eq(customerRefundDestinations.customerId, customer.userId));
  return (
    <RefundDestinationForm amountInCentavos={refund.amountInCentavos} orderId={refund.orderId} refundId={refund.id}
      saved={saved ? { method: saved.method, accountName: saved.accountName, accountNumber: saved.accountNumber, bankName: saved.bankName } : null} />
  );
}

export default function RefundPage({ params }: PageProps<"/profile/refunds/[id]">) {
  return (
    <section className="flex flex-col gap-[30px]">
      <PageHeading eyebrow="Refund" title="Your refund" />
      <Suspense fallback={<div aria-busy="true" className="h-64 max-w-xl animate-pulse bg-surface-container" />}>
        <RefundContent params={params} />
      </Suspense>
    </section>
  );
}
