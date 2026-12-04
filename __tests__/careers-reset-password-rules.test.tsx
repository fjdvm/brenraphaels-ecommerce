// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("token=t"), redirect: vi.fn() }));
vi.mock("@/app/(careers)/careers/(auth)/reset-password/actions", () => ({ submitApplicantResetPassword: vi.fn() }));

import ApplicantResetPasswordPage from "@/app/(careers)/careers/(auth)/reset-password/page";

afterEach(cleanup);

const met = () =>
  screen
    .getAllByRole("listitem")
    .filter((chip) => chip.getAttribute("data-met") === "true")
    .map((chip) => chip.textContent?.replace(" (met)", ""));

test("the new password's rule chips turn green as each rule is met", () => {
  render(<ApplicantResetPasswordPage />);

  expect(screen.getByRole("list", { name: "Password rules" })).toBeTruthy();
  expect(met()).toEqual([]);

  const input = screen.getByLabelText(/^New password/);
  fireEvent.change(input, { target: { value: "ubeubeube" } });
  expect(met()).toEqual(["8+ characters"]);

  fireEvent.change(input, { target: { value: "Ubeubeube1!" } });
  expect(met()).toEqual(["8+ characters", "Uppercase letter", "Number", "Special character"]);
});
