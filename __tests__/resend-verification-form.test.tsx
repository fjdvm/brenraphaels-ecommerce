// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(site)/verify-email/actions", () => ({ resendVerificationEmail: vi.fn(async () => ({})) }));
vi.mock("@/components/features/auth/turnstile-widget", () => ({ TurnstileWidget: () => null }));

import { ResendVerificationForm } from "@/components/features/auth/resend-verification-form";

afterEach(cleanup);

describe("Resend verification email", () => {
  test("after sign-up it sends the signed-up address hidden and shows only the button", () => {
    const { container } = render(<ResendVerificationForm fixedEmail="juan@example.com" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    const hidden = container.querySelector('input[type="hidden"][name="email"]') as HTMLInputElement;
    expect(hidden.value).toBe("juan@example.com");
    expect(screen.getByRole("button", { name: "Resend verification email" })).toBeTruthy();
  });

  test("on sign-in it still asks for the email address", () => {
    render(<ResendVerificationForm defaultEmail="juan@example.com" />);
    expect((screen.getByLabelText(/Email address/) as HTMLInputElement).value).toBe("juan@example.com");
    expect(screen.getByRole("button", { name: "Send a new verification email" })).toBeTruthy();
  });
});
