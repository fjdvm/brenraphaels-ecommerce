import { afterEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  send: vi.fn(),
  signal: vi.fn(),
  listChanged: vi.fn(),
  audit: vi.fn(),
  profileAudit: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); } }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/customer/current-visitor", () => ({
  requireVisitorNeedingDetails: async () => ({ state: "needs-details", userId: "user-1", email: "Jane@Example.com", fullName: "Jane Doe" }),
}));
vi.mock("@/lib/customer/complete-profile", () => ({ completeCustomerProfile: mocks.complete }));
vi.mock("@/lib/customer/sign-up", async (original) => ({
  ...(await original<typeof import("@/lib/customer/sign-up")>()),
  createCustomerStore: () => ({}),
  createWelcomeEmailStore: () => ({ claim: mocks.claim, release: mocks.release }),
}));
vi.mock("@/lib/email/welcome-email", () => ({ sendWelcomeEmail: mocks.send }));
vi.mock("@/lib/notifications/staff-signal", () => ({ scheduleStaffSignal: mocks.signal }));
vi.mock("@/lib/notifications/staff-lists", () => ({ scheduleStaffListChanged: mocks.listChanged }));
vi.mock("@/lib/audit/record", () => ({ recordCustomerAudit: mocks.audit }));
vi.mock("@/lib/customer/profile-audit-server", () => ({ auditProfileEvent: mocks.profileAudit }));

import { submitCompleteProfile } from "@/app/(site)/complete-profile/actions";

afterEach(() => { vi.clearAllMocks(); });

describe("Complete profile finishes a Google sign-up", () => {
  test("tells CREOMS and sends the one welcome email", async () => {
    mocks.complete.mockResolvedValue({ status: "completed", firstName: "Jane" });
    mocks.claim.mockResolvedValue(true);
    await expect(submitCompleteProfile(new FormData())).rejects.toThrow("NEXT_REDIRECT /profile/settings");
    expect(mocks.signal).toHaveBeenCalledWith("Customer");
    expect(mocks.listChanged).toHaveBeenCalledWith("customers");
    expect(mocks.send).toHaveBeenCalledWith("jane@example.com", "Jane");
    expect(mocks.profileAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "customer.welcome_email_sent", outcome: "success" }));
  });

  test("a Customer whose welcome email already went gets none", async () => {
    mocks.complete.mockResolvedValue({ status: "completed", firstName: "Jane" });
    mocks.claim.mockResolvedValue(false);
    await expect(submitCompleteProfile(new FormData())).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  test("a failed welcome email never fails Complete profile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.complete.mockResolvedValue({ status: "completed", firstName: "Jane" });
    mocks.claim.mockResolvedValue(true);
    mocks.send.mockRejectedValue(new Error("SMTP down for jane@example.com"));
    await expect(submitCompleteProfile(new FormData())).rejects.toThrow("NEXT_REDIRECT /profile/settings");
    expect(mocks.release).toHaveBeenCalledWith("user-1");
    expect(mocks.profileAudit).toHaveBeenCalledWith(expect.objectContaining({ outcome: "failure", description: "Welcome email failed: SMTP down for [email]" }));
  });

  test("nothing is sent when the details were not saved", async () => {
    mocks.complete.mockResolvedValue({ status: "email-taken" });
    await expect(submitCompleteProfile(new FormData())).resolves.toMatchObject({ message: expect.any(String) });
    expect(mocks.signal).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });
});
