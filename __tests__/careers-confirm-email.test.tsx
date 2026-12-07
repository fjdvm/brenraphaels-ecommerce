// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { confirmApplicantEmail, refresh, replace } = vi.hoisted(() => ({ confirmApplicantEmail: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/app/(careers)/careers/(portal)/verify-email/actions", () => ({ confirmApplicantEmail }));

import { ConfirmApplicantEmail } from "@/app/(careers)/careers/(portal)/verify-email/confirm-email";

beforeEach(() => { confirmApplicantEmail.mockReset(); refresh.mockReset(); replace.mockReset(); });
afterEach(cleanup);

describe("confirming the emailed link", () => {
  test("a valid link refreshes the session and sends the Applicant straight to My Profile", async () => {
    confirmApplicantEmail.mockResolvedValue("verified");
    render(<ConfirmApplicantEmail token="t" />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/careers/profile"));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(replace.mock.invocationCallOrder[0]!);
    expect(screen.queryByText("Browse open roles")).toBeNull();
  });

  test.each([
    ["expired", /This link has expired/],
    ["invalid", /invalid or was already used/],
  ])("an %s link shows the not-valid message and the sign-in link, and does not redirect", async (outcome, message) => {
    confirmApplicantEmail.mockResolvedValue(outcome);
    render(<ConfirmApplicantEmail token="t" />);
    expect(await screen.findByText("Verification link not valid")).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Applicant sign in" }).getAttribute("href")).toBe("/careers/signin");
    expect(replace).not.toHaveBeenCalled();
  });

  test("a failed confirmation is treated as an invalid link", async () => {
    confirmApplicantEmail.mockRejectedValue(new Error("down"));
    render(<ConfirmApplicantEmail token="t" />);
    expect(await screen.findByText("Verification link not valid")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
