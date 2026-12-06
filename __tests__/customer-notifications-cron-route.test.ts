import { beforeEach, expect, test, vi } from "vitest";

const sendPendingCustomerNotifications = vi.hoisted(() => vi.fn());
const retryFailedOrderEmails = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/notifications/outbox", () => ({ sendPendingCustomerNotifications }));
vi.mock("@/lib/email/retry", () => ({ retryFailedOrderEmails }));
const remindWaitingRefunds = vi.hoisted(() => vi.fn());
vi.mock("@/lib/refunds/reminders", () => ({ remindWaitingRefunds, reminderSender: () => vi.fn() }));
const scheduleStaffSignal = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notifications/staff-signal", () => ({ scheduleStaffSignal }));

import { GET } from "@/app/api/cron/customer-notifications/route";

const request = (token = "secret") => new Request("https://shop.test/api/cron/customer-notifications", { headers: { authorization: `Bearer ${token}` } });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CUSTOMER_NOTIFICATION_CRON_SECRET", "secret");
  sendPendingCustomerNotifications.mockResolvedValue(2);
  retryFailedOrderEmails.mockResolvedValue(1);
  remindWaitingRefunds.mockResolvedValue({ reminded: 0, tickets: 0 });
});

test("refuses a wrong secret and retries nothing", async () => {
  expect((await GET(request("bad"))).status).toBe(401);
  expect(retryFailedOrderEmails).not.toHaveBeenCalled();
});

test("retries Notifications and failed Order emails", async () => {
  const response = await GET(request());
  expect(await response.json()).toEqual({ sent: 2, emailsSent: 1, reminded: 0, tickets: 0 });
});

test("chases refunds waiting for an account on the same run, and tells the team when a Ticket opened (epic-crms#914)", async () => {
  remindWaitingRefunds.mockResolvedValue({ reminded: 2, tickets: 0 });
  expect(await (await GET(request())).json()).toMatchObject({ reminded: 2, tickets: 0 });
  expect(scheduleStaffSignal).not.toHaveBeenCalled();
  remindWaitingRefunds.mockResolvedValue({ reminded: 0, tickets: 1 });
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await (await GET(request())).json()).toMatchObject({ tickets: 1 });
  expect(scheduleStaffSignal).toHaveBeenCalledWith("Ticket");
});

test("a reminder failure never fails the job", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  remindWaitingRefunds.mockRejectedValue(new Error("db down"));
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sent: 2, emailsSent: 1, reminded: 0, tickets: 0 });
});

test("an email retry failure never fails the job", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  retryFailedOrderEmails.mockRejectedValue(new Error("db down"));
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ sent: 2, emailsSent: 0, reminded: 0, tickets: 0 });
});
