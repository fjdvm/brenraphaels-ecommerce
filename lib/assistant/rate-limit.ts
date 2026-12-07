import { getLimiter, minuteWindow, type HitResult } from "../rate-limit/limiter";
import { assistantMinuteLimit } from "./policy";

/** Counts one model call against this Customer's per-minute limit, shared by answers and handoff summaries. */
export function assistantMinute(customerId: string): () => Promise<HitResult> {
  return () => {
    const now = new Date();
    return getLimiter().hit(`ai:assistant:${customerId}`, assistantMinuteLimit, minuteWindow(now), now);
  };
}
