import { z } from "zod";

export const unreadableBodyMessage = "We couldn't read that request. Please try again.";

export type JsonBodyResult<T> =
  | { ok: true; data: T }
  /** `raw` is the parsed JSON (undefined when it was not JSON); `error` is set when it was JSON that failed the schema. */
  | { ok: false; response: Response; raw: unknown; error?: z.ZodError };

/**
 * Reads a route's JSON body through its schema. Not JSON: 400. JSON that fails the schema: 422 with the first issue's
 * message and the per-field messages, so the form or chat can say what to fix.
 */
export async function readJsonBody<S extends z.ZodType>(request: Request, schema: S): Promise<JsonBodyResult<z.output<S>>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { ok: false, raw: undefined, response: Response.json({ error: unreadableBodyMessage }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  const fieldErrors = (z.flattenError(parsed.error) as { fieldErrors: Record<string, string[] | undefined> }).fieldErrors;
  return {
    ok: false,
    raw,
    error: parsed.error,
    response: Response.json({ error: parsed.error.issues[0]?.message ?? unreadableBodyMessage, fieldErrors }, { status: 422 }),
  };
}
