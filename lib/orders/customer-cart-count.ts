"use client";

/**
 * The signed-in Customer's Cart count as the header badge shows it.
 *
 * The server renders the count once with the layout; after that the browser keeps it up to
 * date itself, so adding to the Cart or changing a quantity moves the badge on the click
 * instead of after a page refresh. Undefined until a badge seeds it from the server.
 */
let count: number | undefined;
let lastSeed: number | undefined;
let inFlight = 0;
const listeners = new Set<() => void>();

function publish(next: number) {
  count = Math.max(0, next);
  for (const listener of listeners) listener();
}

export function subscribeToCustomerCartCount(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readCustomerCartCount() {
  return count;
}

/**
 * Takes the count the server rendered. A badge that re-mounts with the same (possibly older)
 * server count changes nothing; a new server count is the truth and replaces it.
 */
export function seedCustomerCartCount(serverCount: number) {
  if (serverCount === lastSeed) return;
  lastSeed = serverCount;
  publish(serverCount);
}

/** Moves the badge by `delta` units straight away, before the server confirms. */
export function adjustCustomerCartCount(delta: number) {
  if (count !== undefined) publish(count + delta);
}

/** Shows an exact count, e.g. the units of a Cart the server just returned. */
export function setCustomerCartCount(next: number) {
  publish(next);
}

/**
 * Waits for a Cart write and takes the count it reports, unless another write is still
 * on its way (its optimistic change would otherwise be undone until it lands).
 */
export async function settleCustomerCartCount<T>(write: Promise<T>, countOf: (result: T) => number): Promise<T> {
  inFlight += 1;
  try {
    const result = await write;
    if (inFlight === 1) publish(countOf(result));
    return result;
  } finally {
    inFlight -= 1;
  }
}

/** For tests: forget every count. */
export function resetCustomerCartCount() {
  count = undefined;
  lastSeed = undefined;
  inFlight = 0;
}
