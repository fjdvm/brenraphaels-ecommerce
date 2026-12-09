"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { connectOrdersLive } from "@/components/features/orders/live-socket";
import { onTabChange } from "@/lib/live/tab-sync";
import type { ConnectOrdersLive, OrdersLiveConnection } from "@/lib/orders/live";

const firstRetryMilliseconds = 3_000;
const longestRetryMilliseconds = 60_000;

/**
 * Keeps every signed-in page current (mounted once in the protected layout). Staff moving an Order or deciding a Return,
 * and the Customer's own changes in another tab or device, send an invalidation signal; the page then refetches the saved
 * data, so a second tab never offers an action that is already done. Events are not replayed, so every connect, including
 * a reconnect, refetches too. Tabs of the same browser are also told at once through `onTabChange`, with no network.
 */
export function LiveOrders({ connect = connectOrdersLive }: { connect?: ConnectOrdersLive }) {
  const router = useRouter();
  const refresh = useRef(router.refresh);
  useEffect(() => {
    refresh.current = router.refresh;
  });

  useEffect(() => onTabChange(() => refresh.current()), []);

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let line: OrdersLiveConnection | null = null;
    let wait = firstRetryMilliseconds;

    const open = () => {
      line = connect({
        onOpen: () => {
          wait = firstRetryMilliseconds;
          refresh.current();
        },
        onEvent: (event) => {
          if (event?.type === "order.updated" || event?.type === "return.updated") refresh.current();
        },
        onClose: () => {
          line = null;
          // Back off so a gateway that stays down or unconfigured is not hit every few seconds forever.
          if (!stopped) retry = setTimeout(open, wait);
          wait = Math.min(wait * 2, longestRetryMilliseconds);
        },
      });
    };

    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      line?.close();
    };
  }, [connect]);

  return null;
}
