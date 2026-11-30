import { beforeEach, describe, expect, test, vi } from "vitest";

const { markAllInboxRead, markInboxRead, refresh, requireCustomer } = vi.hoisted(() => ({
  markAllInboxRead: vi.fn(),
  markInboxRead: vi.fn(),
  refresh: vi.fn(),
  requireCustomer: vi.fn(),
}));

vi.mock("@/lib/customer/current-visitor", () => ({ requireCustomer }));
vi.mock("@/lib/notifications/inbox", () => ({ markAllInboxRead, markInboxRead, liveInboxUrl: vi.fn() }));
vi.mock("next/cache", () => ({ refresh }));

import { markAllNotificationsRead, markNotificationRead } from "@/app/(site)/(protected)/profile/notifications/actions";

describe("Marking Notifications read refreshes the bell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireCustomer.mockResolvedValue({ userId: "customer-1" });
  });

  test("Mark all as read saves, then refreshes the page so the bell count drops to zero", async () => {
    await markAllNotificationsRead();

    expect(markAllInboxRead).toHaveBeenCalledWith("customer-1");
    expect(refresh).toHaveBeenCalledOnce();
    expect(markAllInboxRead.mock.invocationCallOrder[0]).toBeLessThan(refresh.mock.invocationCallOrder[0]);
  });

  test("reading one Notification refreshes the bell too", async () => {
    await markNotificationRead("n-1");

    expect(markInboxRead).toHaveBeenCalledWith("customer-1", "n-1");
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("a failed save does not refresh, so the bell keeps showing the truth", async () => {
    markAllInboxRead.mockRejectedValue(new Error("gateway down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await markAllNotificationsRead();

    expect(refresh).not.toHaveBeenCalled();
  });
});
