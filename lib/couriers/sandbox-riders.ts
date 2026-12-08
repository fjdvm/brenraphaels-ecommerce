/**
 * Lalamove's sandbox assigns every booking the same "TestDriver 34567", whose name (with digits) never passes the rider
 * rules, so test deliveries showed no rider. With sandbox keys the shop swaps in one of these riders instead, picked from
 * the Lalamove order id so one booking always shows the same rider on every read. Never used with production keys.
 * The numbers are a sequential test range, not real people's phones.
 */
export const SANDBOX_RIDERS = [
  { name: "Mark Anthony Reyes", phone: "+639170001101", plate: "NBC 4821" },
  { name: "Jericho Dela Cruz", phone: "+639170001102", plate: "NDF 1937" },
  { name: "Rommel Bautista", phone: "+639170001103", plate: "NAK 6054" },
  { name: "Jayson Villanueva", phone: "+639170001104", plate: "NEH 2718" },
  { name: "Carlo Mendoza", phone: "+639170001105", plate: "NCT 8462" },
] as const;

export type SandboxRider = (typeof SANDBOX_RIDERS)[number];

/** A stable pick for one Lalamove booking (FNV-1a over its order id). */
export function sandboxRider(lalamoveOrderId: string): SandboxRider {
  let hash = 0x811c9dc5;
  for (const character of lalamoveOrderId) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193);
  }
  return SANDBOX_RIDERS[(hash >>> 0) % SANDBOX_RIDERS.length];
}

/** True for Lalamove's sandbox host, the only place the stand-in riders are used. */
export function isLalamoveSandbox(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.endsWith("sandbox.lalamove.com");
  } catch {
    return false;
  }
}
