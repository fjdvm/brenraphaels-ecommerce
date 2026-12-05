import { beforeEach, describe, expect, test, vi } from "vitest";

const redirect = vi.fn((path: string) => { throw new Error(`redirect:${path}`); });
const verifyApplicantEmail = vi.fn();
const careersSession = vi.fn();
const sendVerificationEmail = vi.fn();
const allowAuthAttempt = vi.fn();

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../lib/customer/auth-rate-limit", () => ({ allowAuthAttempt, authRateLimitMessage: "Too many attempts." }));
vi.mock("../lib/careers/auth", () => ({ careersApplicantAuth: { sendVerificationEmail }, careersSession, verifyApplicantEmail }));

const { confirmApplicantEmail, resendApplicantVerification } = await import("../app/(careers)/careers/(portal)/verify-email/actions");

beforeEach(() => {
  vi.clearAllMocks();
  allowAuthAttempt.mockResolvedValue(true);
});

describe("confirming an Applicant email", () => {
  test("passes a valid token on and returns the result", async () => {
    verifyApplicantEmail.mockResolvedValue("verified");
    expect(await confirmApplicantEmail("a".repeat(32))).toBe("verified");
    expect(verifyApplicantEmail).toHaveBeenCalledOnce();
  });

  test("never calls Neon for a missing token", async () => {
    expect(await confirmApplicantEmail(undefined)).toBe("invalid");
    expect(verifyApplicantEmail).not.toHaveBeenCalled();
  });

  test("reports a Neon failure as invalid instead of crashing the page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    verifyApplicantEmail.mockRejectedValue(new Error("Neon down"));
    expect(await confirmApplicantEmail("a".repeat(32))).toBe("invalid");
  });
});

describe("resending the verification email", () => {
  test("sends to the signed-in Applicant's own address", async () => {
    careersSession.mockResolvedValue({ userId: "u1", email: "ana@example.com", fullName: "Ana", verified: false });
    expect((await resendApplicantVerification()).message).toMatch(/new verification link/);
    expect(sendVerificationEmail).toHaveBeenCalledWith("ana@example.com");
  });

  test("sends a signed-out visitor to sign in and an already verified Applicant to their profile", async () => {
    careersSession.mockResolvedValue(null);
    await expect(resendApplicantVerification()).rejects.toThrow("redirect:/careers/signin");
    careersSession.mockResolvedValue({ userId: "u1", email: "ana@example.com", fullName: "Ana", verified: true });
    await expect(resendApplicantVerification()).rejects.toThrow("redirect:/careers/profile");
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  test("stops when the rate limit is reached", async () => {
    careersSession.mockResolvedValue({ userId: "u1", email: "ana@example.com", fullName: "Ana", verified: false });
    allowAuthAttempt.mockResolvedValue(false);
    expect((await resendApplicantVerification()).message).toBe("Too many attempts.");
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });
});
