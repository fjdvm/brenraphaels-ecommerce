// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const { permanentRedirect } = vi.hoisted(() => ({
  permanentRedirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
vi.mock("next/navigation", () => ({ permanentRedirect }));
vi.mock("@/app/(auth)/(signed-out)/google/actions", () => ({ startGoogle: vi.fn() }));

import { SignInForm } from "@/components/features/auth/sign-in-form";
import SignUpPage from "@/app/(auth)/(signed-out)/signup/page";
import ForgotPasswordPage from "@/app/(auth)/(signed-out)/forgot-password/page";
import ResetPasswordPage from "@/app/(auth)/(signed-out)/reset-password/page";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

// Owner's decision, 2026-12-13: the shop is signed into with Google only. No email sign-in, no sign-up.
describe("Google is the only way into the shop", () => {
  test("sign-in offers only Sign in with Google", () => {
    render(<SignInForm />);

    expect(screen.getByRole("button", { name: "Sign in with Google" })).toBeTruthy();
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.queryByText(/become a customer|sign up|create an account|or use your email/i)).toBeNull();
  });

  test("says why Google sign-in did not finish", () => {
    render(<SignInForm googleError="google" />);

    expect(screen.getByText("Google sign-in didn't finish. Please try again.")).toBeTruthy();
  });

  test.each([
    ["/signup", SignUpPage],
    ["/forgot-password", ForgotPasswordPage],
    ["/reset-password", ResetPasswordPage],
  ])("%s sends the Visitor to sign in", (_path, Page) => {
    expect(() => Page()).toThrow("NEXT_REDIRECT");
    expect(permanentRedirect).toHaveBeenCalledWith("/signin");
  });
});
