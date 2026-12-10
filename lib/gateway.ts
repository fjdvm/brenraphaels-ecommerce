export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; see .env.production.example`);
  return value;
}

/** The gateway's refusal, with its HTTP status so callers can tell a busy gateway (429) from an invalid request. */
export class GatewayRefusal extends Error {
  constructor(what: string, readonly status: number, reason: string) {
    super(`The gateway refused the ${what}: ${status}${reason ? ` ${reason}` : ""}`);
  }
}

/** The service's own reason (its `error` and the field paths and messages of `details`), never the values that were sent. */
async function refusalReason(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown; details?: unknown } | null;
  if (!body || typeof body !== "object") return "";
  const issues = Array.isArray(body.details)
    ? body.details.map((issue: { path?: unknown; message?: unknown }) => `${Array.isArray(issue?.path) ? issue.path.join(".") : ""}: ${String(issue?.message ?? "")}`)
    : [];
  return [typeof body.error === "string" ? body.error : "", ...issues].filter(Boolean).join("; ").slice(0, 300);
}

/** POSTs JSON to the api-gateway as the storefront's Caller; throws a `GatewayRefusal` ("The gateway refused the <what>: <status> <reason>") on failure. */
export async function postToGateway(path: string, body: unknown, what: string, fetcher: typeof fetch = fetch, idempotencyKey?: string): Promise<void> {
  const base = required("API_GATEWAY_URL").replace(/\/$/, "");
  const response = await fetcher(`${base}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${required("API_GATEWAY_CALLER_KEY")}`, "Content-Type": "application/json", ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}) },
    body: JSON.stringify(body),
    // A hung gateway must not hold up the caller.
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new GatewayRefusal(what, response.status, await refusalReason(response));
}
