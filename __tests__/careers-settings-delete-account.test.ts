import { afterEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deleteOwn: vi.fn(),
  signOut: vi.fn(),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT ${url}`); }),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/careers/current-applicant", () => ({ requireApplicant: async () => ({ userId: "ana", email: "ana@example.com", fullName: "Ana Cruz" }) }));
vi.mock("@/lib/careers/account-deletion-live", () => ({ liveAccountDeletion: () => ({ deleteOwn: mocks.deleteOwn }) }));
vi.mock("@/lib/careers/auth", () => ({ signOutApplicant: mocks.signOut }));

import { deleteApplicantAccount } from "@/app/(careers)/careers/(portal)/settings/actions";

afterEach(() => { vi.clearAllMocks(); });

describe("Settings' Delete account on Careers", () => {
  test("a deleted account is signed out and sent to Careers home", async () => {
    mocks.deleteOwn.mockResolvedValue({ status: "erased", documents: 1, applicationsKept: 0, alreadyErased: false });
    mocks.signOut.mockRejectedValue(new Error("user gone"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(deleteApplicantAccount()).rejects.toThrow("NEXT_REDIRECT /careers");
    expect(mocks.deleteOwn).toHaveBeenCalledWith("ana");
    expect(mocks.signOut).toHaveBeenCalled();
  });

  test("an Application in progress is listed and nothing is signed out", async () => {
    mocks.deleteOwn.mockResolvedValue({ status: "blocked", applications: [{ referenceNumber: "REF-1", status: "Interview" }] });
    await expect(deleteApplicantAccount()).resolves.toEqual({ blockers: [{ referenceNumber: "REF-1", status: "Interview" }] });
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  test("an HR hold, a pending step or a failure each say so in plain words", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.deleteOwn.mockResolvedValueOnce({ status: "held" });
    await expect(deleteApplicantAccount()).resolves.toMatchObject({ error: expect.stringContaining("HR is keeping your applications on hold") });
    mocks.deleteOwn.mockResolvedValueOnce({ status: "pending", reason: "login" });
    await expect(deleteApplicantAccount()).resolves.toEqual({ error: "We couldn't delete your account. Please try again in a moment." });
    mocks.deleteOwn.mockRejectedValueOnce(new Error("db down"));
    await expect(deleteApplicantAccount()).resolves.toEqual({ error: "We couldn't delete your account. Please try again in a moment." });
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});
