import { describe, expect, test, vi } from "vitest";

import {
  requestApplicantPasswordReset,
  resetApplicantPassword,
  signInApplicant,
  signUpApplicant,
  ApplicantLoginExistsError,
  type ApplicantAuth,
} from "../lib/careers/identity";

function authStub(overrides: Partial<ApplicantAuth> = {}): ApplicantAuth {
  return {
    createLogin: vi.fn().mockResolvedValue(undefined),
    requestPasswordReset: vi.fn().mockResolvedValue(undefined),
    resetPassword: vi.fn().mockResolvedValue("reset"),
    sendVerificationEmail: vi.fn().mockResolvedValue(undefined),
    signIn: vi.fn().mockResolvedValue("signed-in"),
    ...overrides,
  };
}

describe("Applicant identity", () => {
  test("creates an Applicant login and sends that Applicant a verification email", async () => {
    const auth = authStub();

    await expect(signUpApplicant({ firstName: "jane", middleName: "quinn", lastName: "doe", email: "JANE@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth })).resolves.toEqual({ status: "sent", email: "jane@example.com" });
    expect(auth.createLogin).toHaveBeenCalledWith({ name: "Jane Quinn Doe", email: "jane@example.com", password: "Password123!" });
    expect(auth.sendVerificationEmail).toHaveBeenCalledWith("jane@example.com");
  });

  test("a failed extra verification send after the login is made still counts as signed up", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const auth = authStub({ sendVerificationEmail: vi.fn().mockRejectedValue(new Error("Too many requests")) });

    await expect(signUpApplicant({ firstName: "jane", middleName: "", lastName: "doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth })).resolves.toEqual({ status: "sent", email: "jane@example.com" });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  test("an email that already has a login resends the link and says so", async () => {
    const auth = authStub({ createLogin: vi.fn().mockRejectedValue(new ApplicantLoginExistsError()) });

    await expect(signUpApplicant({ firstName: "jane", middleName: "", lastName: "doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth })).resolves.toEqual({ status: "exists", email: "jane@example.com" });
    expect(auth.sendVerificationEmail).toHaveBeenCalledWith("jane@example.com");
  });

  test("any other login failure still fails sign-up and sends nothing", async () => {
    const auth = authStub({ createLogin: vi.fn().mockRejectedValue(new Error("down")) });

    await expect(signUpApplicant({ firstName: "jane", middleName: "", lastName: "doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth })).rejects.toThrow("down");
    expect(auth.sendVerificationEmail).not.toHaveBeenCalled();
  });

  test("adds a chosen suffix after the last name", async () => {
    const auth = authStub();

    await signUpApplicant({ firstName: "juan", middleName: "", lastName: "dela cruz", suffix: "III", email: "juan@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth });
    expect(auth.createLogin).toHaveBeenCalledWith({ name: "Juan Dela Cruz III", email: "juan@example.com", password: "Password123!" });
  });

  test("composes the name without a middle name when none is given", async () => {
    const auth = authStub();

    await signUpApplicant({ firstName: "jane", middleName: "", lastName: "doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth });
    expect(auth.createLogin).toHaveBeenCalledWith({ name: "Jane Doe", email: "jane@example.com", password: "Password123!" });
  });

  test("rejects a name containing characters that aren't part of a name", async () => {
    const auth = authStub();

    await expect(signUpApplicant({ firstName: "Jane123", middleName: "", lastName: "Doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Password123!" }, { auth })).resolves.toMatchObject({ status: "invalid-input" });
    expect(auth.createLogin).not.toHaveBeenCalled();
  });

  test("rejects sign-up when the confirm-password box does not match", async () => {
    const auth = authStub();

    await expect(signUpApplicant({ firstName: "Jane", middleName: "", lastName: "Doe", email: "jane@example.com", password: "Password123!", confirmPassword: "Different123!" }, { auth })).resolves.toMatchObject({ status: "invalid-input", fieldErrors: { confirmPassword: ["Passwords do not match"] } });
    expect(auth.createLogin).not.toHaveBeenCalled();
  });

  test("keeps invalid credentials and unverified Applicants distinct", async () => {
    const auth = authStub({ signIn: vi.fn().mockResolvedValue("unverified") });

    await expect(signInApplicant({ email: "jane@example.com", password: "password123" }, { auth })).resolves.toEqual({ status: "unverified", email: "jane@example.com" });
    await expect(signInApplicant({ email: "not-an-email", password: "" }, { auth })).resolves.toEqual({ status: "invalid", message: "Check the highlighted fields.", fieldErrors: { email: ["Enter a valid email address"], password: ["Enter your password"] } });
  });

  test("does not reveal whether an Applicant exists in password reset", async () => {
    const auth = authStub({ requestPasswordReset: vi.fn().mockRejectedValue(new Error("unknown login")) });

    await expect(requestApplicantPasswordReset("jane@example.com", { auth })).resolves.toEqual({ status: "requested" });
  });

  test("does not send a reset token to Auth until the new passwords validate", async () => {
    const auth = authStub();

    await expect(resetApplicantPassword({ token: "reset-token", password: "password123", confirmPassword: "different" }, { auth })).resolves.toMatchObject({ status: "invalid-password" });
    expect(auth.resetPassword).not.toHaveBeenCalled();
  });
});
