import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createTestDatabase } from "./helpers/test-database";
import { customers, stockOutbox } from "../lib/db/schema";
import type { AuditEvent } from "../lib/audit/gateway";

const send = vi.hoisted(() => vi.fn<(event: AuditEvent) => Promise<void>>(async () => {}));
vi.mock("../lib/audit/gateway", () => ({ writeAuditEvent: send }));

const { customerByEmail, recordAudit, recordJobRun } = await import("../lib/audit/record");
const { createStockReservations } = await import("../lib/orders/stock-reservations");

let close: (() => Promise<void>) | undefined;
let db: Parameters<typeof recordAudit>[1];
beforeEach(async () => {
  const client = await createTestDatabase();
  close = () => client.close();
  db = drizzle(client) as unknown as typeof db;
  await (db as unknown as ReturnType<typeof drizzle>).insert(customers).values({
    id: "c1", firstName: "Maria", lastName: "Santos", fullName: "Maria Santos", email: "maria@example.com", contactNumber: "09170000000", marketingOptIn: false,
  });
  send.mockReset();
  send.mockImplementation(async () => {});
});
afterEach(async () => { await close?.(); });

const rows = () => (db as unknown as ReturnType<typeof drizzle>).select().from(stockOutbox);
const input = { action: "customer.signed_in", outcome: "success" as const, actor: { type: "customer", id: "c1", display_name: "Maria Santos" }, target: { type: "customer", id: "c1", display_name: "Maria Santos" }, description: "Signed in." };

test("saves the event in the outbox, sends it and marks it accepted (#841)", async () => {
  await recordAudit({ ...input, idempotency_key: "k1" }, db, { wait: true });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ source: "Ecommerce", action: "customer.signed_in", idempotency_key: "k1", occurred_at: expect.any(String) }));
  expect(await rows()).toEqual([expect.objectContaining({ key: "k1", kind: "audit", acceptedAt: expect.any(Date) })]);
});

test("keeps a refused event for the cron, which sends it once under the same key", async () => {
  send.mockRejectedValueOnce(new Error("gateway down"));
  await expect(recordAudit({ ...input, idempotency_key: "k2" }, db, { wait: true })).resolves.toBeUndefined();
  expect((await rows())[0].acceptedAt).toBeNull();
  const audit = vi.fn(async () => {});
  const outbox = createStockReservations(db as never);
  await outbox.sendPending({ audit, email: async () => {} });
  await outbox.sendPending({ audit, email: async () => {} });
  expect(audit).toHaveBeenCalledTimes(1);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ idempotency_key: "k2" }));
});

test("a replay of the same key records one event", async () => {
  await recordAudit({ ...input, idempotency_key: "k3" }, db, { wait: true });
  await recordAudit({ ...input, idempotency_key: "k3" }, db, { wait: true });
  expect(await rows()).toHaveLength(1);
});

test("finds the Customer an email belongs to, by their own name", async () => {
  expect(await customerByEmail(" MARIA@example.com ", db)).toEqual({ type: "customer", id: "c1", display_name: "Maria Santos" });
  expect(await customerByEmail("nobody@example.com", db)).toBeNull();

});

test("records a scheduled job only when it changed something", async () => {
  await recordJobRun({ id: "j", name: "Job" }, "assistant_chat.purged", 0, "nothing");
  expect(send).not.toHaveBeenCalled();
});
