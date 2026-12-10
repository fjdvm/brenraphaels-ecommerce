// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/(careers)/careers/(auth)/signin/actions", () => ({ submitApplicantSignIn: mocks.submit }));
vi.mock("@/app/(careers)/careers/(auth)/google/actions", () => ({ startApplicantGoogle: vi.fn() }));

import ApplicantSignInPage from "@/app/(careers)/careers/(auth)/signin/page";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Careers sign-in before the email is verified", () => {
  test("the verification step shows in green, not as an error", async () => {
    mocks.submit.mockResolvedValue({ unverified: true, message: "Almost there: open the verification link we emailed you, then sign in.", values: { email: "ana@example.com" } });
    render(<ApplicantSignInPage />);
    fireEvent.submit(screen.getByLabelText(/Email address/).closest("form")!);
    const notice = await waitFor(() => screen.getByRole("status"));
    expect(notice.textContent).toContain("open the verification link");
    expect(notice.className).toContain("text-success");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("a wrong password still shows as an error", async () => {
    mocks.submit.mockResolvedValue({ message: "Email or password is incorrect.", values: { email: "ana@example.com" } });
    render(<ApplicantSignInPage />);
    fireEvent.submit(screen.getByLabelText(/Email address/).closest("form")!);
    expect((await waitFor(() => screen.getByRole("alert"))).textContent).toBe("Email or password is incorrect.");
  });
});
