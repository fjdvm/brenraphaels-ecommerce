import { scheduleOrdersChanged } from "./staff-signal";

/**
 * Wraps an internal write route so every accepted change tells the open CREOMS tabs to refresh: a Staff member's other tab
 * then stops offering an inspection, refund or write-off that is already done. Refusals change nothing, so they send nothing.
 */
export function signalStaffOnSuccess<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args) => {
    const response = await handler(...args);
    if (response.ok) scheduleOrdersChanged();
    return response;
  };
}
