// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { createLogin, sendVerificationEmail } = vi.hoisted(() => ({ createLogin: vi.fn(), sendVerificationEmail: vi.fn() }));
vi.mock("@/lib/careers/auth", () => ({ careersApplicantAuth: { createLogin, sendVerificationEmail } }));
const { allowAuthAttempt, claimResend } = vi.hoisted(() => ({ allowAuthAttempt: vi.fn(), claimResend: vi.fn() }));
vi.mock("@/lib/customer/auth-rate-limit", () => ({ allowAuthAttempt, authRateLimitMessage: "Too many attempts." }));
vi.mock("@/lib/customer/verification-resend-store", () => ({ createVerificationResendStore: () => ({ claimResend }) }));
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));

import { CareersToaster } from "@/app/(careers)/careers/_components/action-toast";
import { resendApplicantSignUpVerification, submitApplicantSignUp } from "@/app/(careers)/careers/(auth)/signup/actions";
import ApplicantSignUpPage from "@/app/(careers)/careers/(auth)/signup/page";

function form(overrides: Record<string, string> = {}) {
  const data = new FormData();
  const values = { firstName: "Juan", middleName: "", lastName: "Dela Cruz", email: "juan@example.com", password: "Passw0rd!x", confirmPassword: "Passw0rd!x", ...overrides };
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  createLogin.mockReset();
  sendVerificationEmail.mockReset();
  allowAuthAttempt.mockReset().mockResolvedValue(true);
  claimResend.mockReset().mockResolvedValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  cleanup();
  vi.restoreAllMocks();
});

describe("Careers sign-up action", () => {
  test("words an incomplete email and a password mismatch as the design does", async () => {
    const state = await submitApplicantSignUp({}, form({ email: "fitz.martin@gmail", confirmPassword: "Different1!" }));
    expect(state.status).toBe("invalid");
    expect(state.fieldErrors?.email).toEqual(["Enter a full email address, like name@gmail.com"]);
    expect(state.fieldErrors?.confirmPassword).toEqual(["Passwords don’t match"]);
    expect(createLogin).not.toHaveBeenCalled();
  });

  test("rejects a character a name never holds with the validator's message, and does not strip it", async () => {
    const state = await submitApplicantSignUp({}, form({ firstName: "Juan3" }));
    expect(state.status).toBe("invalid");
    expect(state.fieldErrors?.firstName?.[0]).toMatch(/\S/);
    expect(state.fieldErrors?.firstName?.[0]).not.toBe("Enter a full email address, like name@gmail.com");
    expect(state.values?.firstName).toBe("Juan3");
    expect(createLogin).not.toHaveBeenCalled();
  });

  test("reports success when the login was made even if the extra verification send fails", async () => {
    createLogin.mockResolvedValue(undefined);
    sendVerificationEmail.mockRejectedValue(new Error("rate limited"));
    const state = await submitApplicantSignUp({}, form());
    expect(state).toEqual({ status: "sent", email: "juan@example.com", message: "We sent a verification link to juan@example.com." });
    expect(createLogin).toHaveBeenCalledTimes(1);
  });

  test("trying again with an email that already has a login resends the link instead of failing", async () => {
    const { ApplicantLoginExistsError } = await import("@/lib/careers/identity");
    createLogin.mockRejectedValue(new ApplicantLoginExistsError());
    sendVerificationEmail.mockResolvedValue(undefined);
    const state = await submitApplicantSignUp({}, form());
    expect(state.status).toBe("exists");
    expect(state.message).toContain("juan@example.com already has an Applicant account");
    expect(sendVerificationEmail).toHaveBeenCalledWith("juan@example.com");
  });

  test("adds the chosen suffix to the login's name and refuses one not on the list", async () => {
    createLogin.mockResolvedValue(undefined);
    sendVerificationEmail.mockResolvedValue(undefined);
    expect((await submitApplicantSignUp({}, form({ suffix: "Jr." }))).status).toBe("sent");
    expect(createLogin).toHaveBeenCalledWith({ name: "Juan Dela Cruz Jr.", email: "juan@example.com", password: "Passw0rd!x" });
    const refused = await submitApplicantSignUp({}, form({ suffix: "Esq." }));
    expect(refused.status).toBe("invalid");
    expect(refused.fieldErrors?.suffix).toEqual(["Choose a suffix from the list"]);
    expect(refused.values?.suffix).toBe("Esq.");
  });

  test("a general failure keeps what was typed, never the passwords", async () => {
    createLogin.mockRejectedValue(new Error("down"));
    const state = await submitApplicantSignUp({}, form());
    expect(state.status).toBe("failed");
    expect(state.message).toBe("We couldn't create your Applicant account. Please try again.");
    expect(state.values).toEqual({ firstName: "Juan", middleName: "", lastName: "Dela Cruz", suffix: "", email: "juan@example.com" });
  });
});

function emailForm(email: string) {
  const data = new FormData();
  data.set("email", email);
  return data;
}

describe("Careers Resend verification email after sign-up", () => {
  test("sends a new link to the address, under its own Careers cooldown key", async () => {
    sendVerificationEmail.mockResolvedValue(undefined);
    const state = await resendApplicantSignUpVerification({}, emailForm("Juan@Example.com"));
    expect(state.message).toBe("If that email needs verifying, we sent a new link.");
    expect(claimResend).toHaveBeenCalledWith("careers:juan@example.com", expect.any(Date));
    expect(sendVerificationEmail).toHaveBeenCalledWith("juan@example.com");
  });

  test("gives the same reply when the send fails, so it never tells who has an account", async () => {
    sendVerificationEmail.mockRejectedValue(new Error("already verified"));
    const state = await resendApplicantSignUpVerification({}, emailForm("juan@example.com"));
    expect(state.message).toBe("If that email needs verifying, we sent a new link.");
  });

  test("waits a minute between emails and respects the visitor limit", async () => {
    claimResend.mockResolvedValue(false);
    expect((await resendApplicantSignUpVerification({}, emailForm("juan@example.com"))).message).toBe("Please wait a minute before requesting another email.");
    allowAuthAttempt.mockResolvedValue(false);
    expect((await resendApplicantSignUpVerification({}, emailForm("juan@example.com"))).message).toBe("Too many attempts.");
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  test("refuses an address that is not an email", async () => {
    expect((await resendApplicantSignUpVerification({}, emailForm("nope"))).message).toBe("Enter a valid email address.");
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });
});

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(new RegExp(`^${label}\\*?$`)), { target: { value } });
}

describe("Careers sign-up page", () => {
  test("offers an optional Suffix list beside the middle name", () => {
    render(<ApplicantSignUpPage />);
    const suffix = screen.getByLabelText("Suffix (optional)") as HTMLSelectElement;
    expect(suffix.name).toBe("suffix");
    expect(suffix.value).toBe("");
    expect([...suffix.options].map((option) => option.value)).toEqual(["", "Jr.", "Sr.", "II", "III", "IV", "V"]);
  });

  test("shows field errors beside the fields and keeps the typed values", async () => {
    render(<ApplicantSignUpPage />);
    fill("First name", "Juan");
    fill("Last name", "Dela Cruz");
    fill("Email address", "fitz.martin@gmail");
    fill("Password", "Passw0rd!x");
    fill("Confirm password", "Different1!");
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /create applicant account/i }).closest("form")!);
    });
    const email = await screen.findByText("Enter a full email address, like name@gmail.com");
    expect(email.closest("[role=alert]")).toBeTruthy();
    expect(screen.getByLabelText(/^Email address\*?$/).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Passwords don’t match")).toBeTruthy();
    expect((screen.getByLabelText(/^Email address\*?$/) as HTMLInputElement).value).toBe("fitz.martin@gmail");
    expect((screen.getByLabelText(/^First name\*?$/) as HTMLInputElement).value).toBe("Juan");
  });

  test("a general failure shows a clear message and the Retry card, and keeps typed values", async () => {
    createLogin.mockRejectedValue(new Error("down"));
    render(<><CareersToaster /><ApplicantSignUpPage /></>);
    fill("First name", "Juan");
    fill("Last name", "Dela Cruz");
    fill("Email address", "juan@example.com");
    fill("Password", "Passw0rd!x");
    fill("Confirm password", "Passw0rd!x");
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /create applicant account/i }).closest("form")!);
    });
    await waitFor(() => expect(screen.getAllByText("We couldn't create your Applicant account. Please try again.").length).toBeGreaterThan(1));
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect((screen.getByLabelText(/^Email address\*?$/) as HTMLInputElement).value).toBe("juan@example.com");
    expect((screen.getByLabelText(/^First name\*?$/) as HTMLInputElement).value).toBe("Juan");
  });

  test("a successful sign-up shows a green notice with the email address, not an error", async () => {
    createLogin.mockResolvedValue(undefined);
    sendVerificationEmail.mockResolvedValue(undefined);
    render(<><CareersToaster /><ApplicantSignUpPage /></>);
    fill("First name", "Juan");
    fill("Last name", "Dela Cruz");
    fill("Email address", "juan@example.com");
    fill("Password", "Passw0rd!x");
    fill("Confirm password", "Passw0rd!x");
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /create applicant account/i }).closest("form")!);
    });
    const notice = await screen.findByText(/We sent a verification link to juan@example\.com\./);
    const box = notice.closest("[role=status]")!;
    expect(box).toBeTruthy();
    expect(box.textContent).toContain("Check your inbox.");
    expect(box.textContent).toContain("Open it to finish creating your account.");
    expect(box.className).toContain("text-success");
    expect(box.className).not.toContain("red");
    expect(notice.closest("[role=alert]")).toBeNull();
    expect(screen.getByRole("button", { name: "Resend verification email" })).toBeTruthy();
  });

  test("a failed sign-up still shows its message in red", async () => {
    createLogin.mockRejectedValue(new Error("down"));
    render(<><CareersToaster /><ApplicantSignUpPage /></>);
    fill("First name", "Juan");
    fill("Last name", "Dela Cruz");
    fill("Email address", "juan@example.com");
    fill("Password", "Passw0rd!x");
    fill("Confirm password", "Passw0rd!x");
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /create applicant account/i }).closest("form")!);
    });
    const alert = await waitFor(() => document.querySelector("form [role=alert]")!);
    expect(alert.className).toContain("text-red-700");
    expect(document.querySelector("form [role=status]")).toBeNull();
  });

  test("shows the shared loading card while creating the account", async () => {
    let release!: () => void;
    createLogin.mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
    render(<><CareersToaster /><ApplicantSignUpPage /></>);
    fill("First name", "Juan");
    fill("Last name", "Dela Cruz");
    fill("Email address", "juan@example.com");
    fill("Password", "Passw0rd!x");
    fill("Confirm password", "Passw0rd!x");
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /create applicant account/i }).closest("form")!);
    });
    expect(await screen.findByRole("progressbar")).toBeTruthy();
    await act(async () => release());
  });
});
