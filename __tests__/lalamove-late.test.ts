import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { customers, failedDeliveries, orderEmailOutcomes, orderLalamoveBookings, orders } from "../lib/db/schema";
import { DEFAULT_LATE_LIMITS, loadLateLimits, markLateDeliveries } from "../lib/orders/lalamove-late";
import { createTestDatabase } from "./helpers/test-database";

const { sendMail, signal, state } = vi.hoisted(() => ({ sendMail: vi.fn(), signal: vi.fn(), state: { db: undefined as unknown } }));
vi.mock("../lib/email/brevo-transport", () => ({
  createBrevoTransport: () => ({ transport: { sendMail }, sender: { address: "shop@brenraphaels.test" } }),
  requiredEnvironment: () => "https://shop.example.test",
}));
vi.mock("@/lib/db", () => ({ getDatabase: () => state.db }));
vi.mock("@/lib/notifications/staff-signal", () => ({ scheduleStaffSignal: signal }));
vi.mock("@/lib/audit/record", () => ({ recordJobRun: vi.fn() }));

const clients: Awaited<ReturnType<typeof createTestDatabase>>[] = [];
afterEach(async () => { for (const client of clients.splice(0)) await client.close(); });
beforeEach(() => { sendMail.mockReset(); sendMail.mockResolvedValue({ messageId: "<m1>" }); signal.mockReset(); });

const NOW = new Date("2026-12-07T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

async function delivery(booking: Partial<typeof orderLalamoveBookings.$inferInsert> = {}, order: Partial<typeof orders.$inferInsert> = {}) {
  const client = await createTestDatabase(); clients.push(client);
  const db = drizzle(client);
  await db.insert(customers).values({ id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09171234567", marketingOptIn: false });
  const [row] = await db.insert(orders).values({
    customerId: "c1", status: "dispatched", fulfillmentMethod: "delivery", paymentMethod: "gcash", subtotalInCentavos: 50000, courier: "Lalamove", ...order,
  }).returning();
  await db.insert(orderLalamoveBookings).values({
    id: "LL1", orderId: row.id, status: "ASSIGNING_DRIVER", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana", serviceType: "MOTORCYCLE",
    createdAt: minutesAgo(31), ...booking,
  });
  return { db, order: row };
}

describe("Marking late Lalamove deliveries (epic-crms#920)", () => {
  test("no rider or no pickup within the limit of booking marks the delivery late, once", async () => {
    const { db, order } = await delivery({ status: "ON_GOING" });
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, NOW)).toEqual([{ orderId: order.id, bookingId: "LL1", reason: "no-pickup" }]);
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, new Date(NOW.getTime() + 3_600_000))).toEqual([]);
    expect((await db.select().from(orderLalamoveBookings))[0]).toMatchObject({ lateReason: "no-pickup", lateAt: NOW });
  });

  test("within the limit nothing is late", async () => {
    const { db } = await delivery({ createdAt: minutesAgo(29) });
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
  });

  test("no rider found and never rebooked is late; a later booking of the same delivery never marks it again", async () => {
    const { db, order } = await delivery({ status: "EXPIRED", noRiderAt: minutesAgo(25) }, { status: "preparing", courier: null });
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, NOW)).toHaveLength(1);
    await db.insert(orderLalamoveBookings).values({ id: "LL2", orderId: order.id, status: "PICKED_UP", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana", estimatedArrivalAt: minutesAgo(120) });
    await db.update(orders).set({ status: "dispatched", courier: "Lalamove" });
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
  });

  test("a rider cancelling that is quickly rebooked and picked up in time is never late", async () => {
    const { db, order } = await delivery({ status: "CANCELED", noRiderAt: minutesAgo(28), createdAt: minutesAgo(40) });
    await db.insert(orderLalamoveBookings).values({ id: "LL2", orderId: order.id, status: "PICKED_UP", priceInCentavos: 10500, bookedById: "s1", bookedByName: "Ana",
      createdAt: minutesAgo(27), pickedUpAt: minutesAgo(15), estimatedArrivalAt: minutesAgo(-5) });
    expect(await markLateDeliveries(db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
  });

  test("past the estimated arrival by the limit is late", async () => {
    const onTime = await delivery({ status: "PICKED_UP", pickedUpAt: minutesAgo(50), estimatedArrivalAt: minutesAgo(29) });
    expect(await markLateDeliveries(onTime.db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
    const late = await delivery({ status: "PICKED_UP", pickedUpAt: minutesAgo(50), estimatedArrivalAt: minutesAgo(31) });
    expect(await markLateDeliveries(late.db, DEFAULT_LATE_LIMITS, NOW)).toEqual([{ orderId: late.order.id, bookingId: "LL1", reason: "past-eta" }]);
  });

  test("a delivery Staff took over is never late: delivered, a manual courier, or an open failed delivery", async () => {
    const delivered = await delivery({}, { status: "delivered" });
    expect(await markLateDeliveries(delivered.db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
    const manual = await delivery({ status: "EXPIRED", noRiderAt: minutesAgo(25) }, { courier: "Grab" });
    expect(await markLateDeliveries(manual.db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
    const failed = await delivery({ status: "PICKED_UP", estimatedArrivalAt: minutesAgo(90) });
    await failed.db.insert(failedDeliveries).values({ id: "f1", orderId: failed.order.id, reason: "Recipient unreachable", nextStep: "request-cancellation", customerMessage: "x", staffId: "lalamove", staffName: "Lalamove" });
    expect(await markLateDeliveries(failed.db, DEFAULT_LATE_LIMITS, NOW)).toEqual([]);
  });

  test("the limits come from the settings: a check switched off is skipped, and longer limits wait longer", async () => {
    const { db } = await delivery({ status: "ON_GOING", createdAt: minutesAgo(50) });
    expect(await markLateDeliveries(db, { noPickupMinutes: 60, pastEtaMinutes: 30 }, NOW)).toEqual([]);
    expect(await markLateDeliveries(db, { noPickupMinutes: null, pastEtaMinutes: 30 }, NOW)).toEqual([]);
    expect(await markLateDeliveries(db, { noPickupMinutes: 45, pastEtaMinutes: 30 }, NOW)).toHaveLength(1);
  });
});

describe("The late limits CREOMS saves", () => {
  async function withSettings(settings: unknown) {
    const client = await createTestDatabase(); clients.push(client);
    const db = drizzle(client);
    await db.execute(sql`create schema if not exists crms`);
    await db.execute(sql`create table crms.automatic_checks (singleton boolean primary key default true, settings jsonb not null default '{}'::jsonb)`);
    await db.execute(sql`insert into crms.automatic_checks (singleton, settings) values (true, ${JSON.stringify(settings)}::jsonb)`);
    return db;
  }

  test("reads both minutes from Automatic checks", async () => {
    const db = await withSettings({ delivery: { noPickup: { enabled: true, minutes: 45 }, pastEta: { enabled: true, minutes: 20 } } });
    expect(await loadLateLimits(db)).toEqual({ noPickupMinutes: 45, pastEtaMinutes: 20 });
  });

  test("a switched-off check is null; unset or invalid values fall back to 30", async () => {
    const db = await withSettings({ delivery: { noPickup: { enabled: false, minutes: 45 }, pastEta: { enabled: true, minutes: 0 } } });
    expect(await loadLateLimits(db)).toEqual({ noPickupMinutes: null, pastEtaMinutes: 30 });
    expect(await loadLateLimits(await withSettings({}))).toEqual(DEFAULT_LATE_LIMITS);
  });

  test("an unreadable table gives the defaults", async () => {
    const client = await createTestDatabase(); clients.push(client);
    expect(await loadLateLimits(drizzle(client))).toEqual(DEFAULT_LATE_LIMITS);
  });
});

describe("The late cron", () => {
  test("emails the Customer one Delayed email per delivery, with no rider phone, and signals the team", async () => {
    const { db, order } = await delivery({ status: "ON_GOING", createdAt: new Date(Date.now() - 40 * 60_000), driverName: "Juan", driverPhone: "+639181234567" });
    state.db = db;
    vi.stubEnv("CRON_SECRET", "secret");
    const { GET } = await import("../app/api/cron/lalamove-late/route");
    const call = () => GET(new Request("https://shop.test/api/cron/lalamove-late", { headers: { authorization: "Bearer secret" } }));
    expect(await (await call()).json()).toEqual({ late: 1, released: 0 });
    expect(await (await call()).json()).toEqual({ late: 0, released: 0 });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const message = sendMail.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(message).toMatchObject({ to: "maria@example.com", subject: `Order #${order.id} is running late` });
    expect(message.text).not.toContain("0918");
    expect(await db.select().from(orderEmailOutcomes)).toEqual([expect.objectContaining({ kind: "delivery-delayed", occurrence: "LL1", status: "sent" })]);
    expect(signal).toHaveBeenCalledTimes(1);
    expect(signal).toHaveBeenCalledWith("Delivery");
    vi.unstubAllEnvs();
  });

  test("refuses without the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "secret");
    const { GET } = await import("../app/api/cron/lalamove-late/route");
    expect((await GET(new Request("https://shop.test/api/cron/lalamove-late"))).status).toBe(401);
    vi.unstubAllEnvs();
  });
});
