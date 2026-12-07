import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** The rows of a raw query, whichever shape the driver returns them in. */
export function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : ((result as { rows?: T[] }).rows ?? [])) as T[];
}

/** True when the error says an HRMS table or column is not there yet (Careers reads HRMS-owned tables and must not break before HRMS has created them). */
export function isMissingHrmsTable(error: unknown) {
  const code = (error as { code?: unknown; cause?: { code?: unknown } }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
  return code === "42P01" || code === "42703" || /hrms_\w+.*does not exist|column .* does not exist/.test(String((error as Error).message));
}

/** Runs a read of HRMS-owned data; it reads as `fallback` until HRMS has created what it needs. */
export async function readHrms<T>(db: Db, query: ReturnType<typeof sql>, fallback: T[] = []): Promise<T[]> {
  try {
    return rowsOf<T>(await db.execute(query));
  } catch (error) {
    if (isMissingHrmsTable(error)) return fallback;
    throw error;
  }
}
