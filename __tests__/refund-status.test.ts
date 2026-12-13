import { expect, test } from "vitest";

import { nextStatus } from "../lib/refunds/status";

test.each([
  ["waiting-destination", "destination-saved", "pending"],
  ["waiting-destination", "manual", "manual-done"],
  ["pending", "xendit-succeeded", "succeeded"],
  ["pending", "xendit-failed", "failed"],
  ["failed", "retry", "pending"],
  ["failed", "manual", "manual-done"],
  // Refunds are sent by hand since 2026-12-13: a pending one is marked Refunded by the Manager.
  ["pending", "manual", "manual-done"],
] as const)("%s + %s → %s", (from, event, to) => {
  expect(nextStatus(from, event)).toBe(to);
});

test.each([
  ["succeeded", "xendit-failed"],
  ["succeeded", "retry"],
  ["succeeded", "manual"],
  ["pending", "xendit-pending"],
  ["pending", "retry"],
  ["manual-done", "xendit-succeeded"],
  ["failed", "xendit-succeeded"],
  ["waiting-destination", "xendit-succeeded"],
] as const)("%s ignores %s", (from, event) => {
  expect(nextStatus(from, event)).toBeNull();
});
