import { beforeEach, describe, expect, it, vi } from "vitest";

const { postToGateway, scheduled } = vi.hoisted(() => ({ postToGateway: vi.fn(), scheduled: [] as (() => Promise<void>)[] }));
vi.mock("@/lib/gateway", () => ({ postToGateway }));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => scheduled.push(task) }));

import { scheduleStaffListChanged } from "@/lib/notifications/staff-lists";

describe("Staff list signals", () => {
  beforeEach(() => {
    postToGateway.mockReset();
    scheduled.length = 0;
  });

  it("publishes only the list's name, after the response", async () => {
    scheduleStaffListChanged("tickets");
    expect(postToGateway).not.toHaveBeenCalled();
    await scheduled[0]();
    expect(postToGateway).toHaveBeenCalledWith("/notifications/staff/changed", { topic: "tickets" }, "Staff tickets signal");
  });

  it("never throws when the gateway refuses", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    postToGateway.mockRejectedValue(new Error("down"));
    scheduleStaffListChanged("customers");
    await expect(scheduled[0]()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});
