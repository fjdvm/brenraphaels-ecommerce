/**
 * Same-browser tab sync. When a Customer changes something in one tab (asks to cancel, pays, rates, returns), the other tabs
 * of the same browser are told at once so they refetch and stop offering an action that is already done. It is an event, not
 * polling: nothing is sent on a timer, and other browsers and devices hear the same change through the live Orders socket.
 */
export type TabChange = { kind: string; id?: string | number };

const channelName = "brenraphaels-live";

function channel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  try {
    return new BroadcastChannel(channelName);
  } catch {
    return null;
  }
}

/** Tells the other tabs that something changed; this tab refreshes itself through its own action. */
export function announceChange(change: TabChange): void {
  const line = channel();
  if (!line) return;
  try {
    line.postMessage(change);
  } finally {
    line.close();
  }
}

/** Calls `onChange` whenever another tab announces a change; returns the unsubscribe. */
export function onTabChange(onChange: (change: TabChange) => void): () => void {
  const line = channel();
  if (!line) return () => {};
  line.onmessage = (event: MessageEvent<TabChange>) => onChange(event.data);
  return () => line.close();
}
