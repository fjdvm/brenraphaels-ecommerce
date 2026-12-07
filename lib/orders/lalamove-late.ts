import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
type Reader = { execute: (query: ReturnType<typeof sql>) => PromiseLike<unknown> };

/** Minutes; null when the Manager switched that check off in CREOMS. */
export type LateLimits = { noPickupMinutes: number | null; pastEtaMinutes: number | null };
export type LateDelivery = { orderId: number; bookingId: string; reason: "no-pickup" | "past-eta" };

/** The defaults CREOMS shows until a Manager changes them (Commerce Settings → Automatic checks → Lalamove deliveries). */
export const DEFAULT_LATE_LIMITS: LateLimits = { noPickupMinutes: 30, pastEtaMinutes: 30 };
const MIN_MINUTES = 5;
const MAX_MINUTES = 1440;

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) ? result : (result as { rows?: T[] }).rows ?? []) as T[];

function limitOf(rule: unknown, fallback: number): number | null {
  if (!rule || typeof rule !== "object") return fallback;
  const { enabled, minutes } = rule as { enabled?: unknown; minutes?: unknown };
  if (enabled === false) return null;
  return Number.isInteger(minutes) && (minutes as number) >= MIN_MINUTES && (minutes as number) <= MAX_MINUTES ? minutes as number : fallback;
}

/**
 * The two Lalamove late limits a Manager sets in CREOMS's Commerce Settings → Automatic checks (`crms.automatic_checks`,
 * group `delivery`), read fresh each run like the other shared settings; the defaults when unset, invalid or unreadable.
 */
export async function loadLateLimits(reader: Reader): Promise<LateLimits> {
  try {
    const result = await reader.execute(sql`select settings->'delivery' as delivery from crms.automatic_checks where singleton`);
    const delivery = rowsOf<{ delivery: Record<string, unknown> | null }>(result)[0]?.delivery ?? {};
    return {
      noPickupMinutes: limitOf(delivery.noPickup, DEFAULT_LATE_LIMITS.noPickupMinutes!),
      pastEtaMinutes: limitOf(delivery.pastEta, DEFAULT_LATE_LIMITS.pastEtaMinutes!),
    };
  } catch (error) {
    console.error("The Lalamove late limits could not be read; using the defaults", error);
    return DEFAULT_LATE_LIMITS;
  }
}

/**
 * Marks late Lalamove deliveries, once per delivery (epic-crms#920). An Order's bookings are one delivery, judged on its
 * latest booking:
 * - **no pickup:** no rider picked the goods up within `noPickupMinutes` of the first booking. The booking is still looking
 *   for or waiting on a rider, or it ended with no rider and the Order is back in preparing, never rebooked or handed over.
 * - **past the estimated arrival:** the rider has the goods and `pastEtaMinutes` have passed since the estimated arrival.
 * A delivery Staff took over (cancelled, delivered, a manual courier, a failed delivery) is never late. The unique index on
 * one late booking per Order makes a second run, or a run racing this one, mark nothing new.
 */
export async function markLateDeliveries(db: Db, limits: LateLimits, now: Date = new Date()): Promise<LateDelivery[]> {
  if (limits.noPickupMinutes === null && limits.pastEtaMinutes === null) return [];
  const noPickup = limits.noPickupMinutes;
  const pastEta = limits.pastEtaMinutes;
  const found = rowsOf<{ order_id: number; booking_id: string; reason: "no-pickup" | "past-eta" }>(await db.execute(sql`
    with latest as (
      select distinct on (b.order_id) b.*, min(b.created_at) over (partition by b.order_id) as first_booked_at
      from order_lalamove_bookings b order by b.order_id, b.created_at desc
    )
    select l.order_id, l.id as booking_id,
      case when l.status = 'PICKED_UP' then 'past-eta' else 'no-pickup' end as reason
    from latest l join orders o on o.id = l.order_id
    where not exists (select 1 from order_lalamove_bookings x where x.order_id = l.order_id and x.late_at is not null)
      and not exists (select 1 from failed_deliveries f where f.order_id = l.order_id and f.rebooked_at is null)
      and (
        (${noPickup}::integer is not null
          and l.first_booked_at <= ${now.toISOString()}::timestamptz - make_interval(mins => ${noPickup}::integer)
          and not exists (select 1 from order_lalamove_bookings p where p.order_id = l.order_id
            and (p.picked_up_at is not null or p.status in ('PICKED_UP', 'COMPLETED')))
          and ((l.status in ('ASSIGNING_DRIVER', 'ON_GOING') and o.status = 'dispatched' and o.courier = 'Lalamove')
            or (l.no_rider_at is not null and o.status = 'preparing')))
        or (${pastEta}::integer is not null and l.status = 'PICKED_UP' and o.status = 'dispatched' and o.courier = 'Lalamove'
          and l.estimated_arrival_at <= ${now.toISOString()}::timestamptz - make_interval(mins => ${pastEta}::integer))
      )`));

  const marked: LateDelivery[] = [];
  for (const row of found) {
    try {
      const updated = rowsOf<{ id: string }>(await db.execute(sql`
        update order_lalamove_bookings set late_at = ${now.toISOString()}::timestamptz, late_reason = ${row.reason}, updated_at = now()
        where id = ${row.booking_id} and late_at is null
          and not exists (select 1 from order_lalamove_bookings x where x.order_id = ${row.order_id} and x.late_at is not null)
        returning id`));
      if (updated.length) marked.push({ orderId: row.order_id, bookingId: row.booking_id, reason: row.reason });
    } catch (error) {
      // A concurrent run marked this delivery first (the one-late-per-Order index): nothing more to do.
      console.error(`Order #${row.order_id} could not be marked late`, error instanceof Error ? error.message : error);
    }
  }
  return marked;
}
