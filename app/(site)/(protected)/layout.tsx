import { Suspense, type ReactNode } from "react";

import { LiveOrders } from "@/components/features/orders/live-orders";
import { Skeleton } from "@/components/ui/skeleton";
import { requireCustomer } from "@/lib/customer/current-visitor";

function ProtectedGateFallback() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

// Every page in this group needs a signed-in Customer with saved details. The
// proxy only does a fast cookie check; this is the real check. Every page here also stays live: a change made in another
// tab, on another device or by Staff refreshes it, so no page offers an action that is already done.
async function ProtectedGate({ children }: { children: ReactNode }) {
  await requireCustomer();
  return (
    <>
      <LiveOrders />
      {children}
    </>
  );
}

export default function ProtectedLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<ProtectedGateFallback />}>
      <ProtectedGate>{children}</ProtectedGate>
    </Suspense>
  );
}
