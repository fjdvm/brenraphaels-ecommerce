// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

vi.mock("@/app/(careers)/careers/(portal)/settings/actions", () => ({ deleteApplicantAccount: vi.fn() }));

import { DeleteAccountCard } from "@/app/(careers)/careers/(portal)/settings/delete-account-card";
import { employeeDeletionMessage } from "@/lib/careers/employee-deletion-message";

afterEach(() => { cleanup(); });

describe("Careers Settings' Delete account card", () => {
  test("an Applicant can start deleting", () => {
    render(<DeleteAccountCard />);
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeTruthy();
    expect(screen.queryByTestId("employee-cannot-delete")).toBeNull();
  });

  test("someone with a Portal employee account sees why, a link to the Portal, and no delete button", () => {
    render(<DeleteAccountCard employee={{ portalUrl: "https://portal.example/login" }} />);
    expect(screen.getByTestId("employee-cannot-delete").textContent).toContain(employeeDeletionMessage);
    expect(screen.getByRole("link", { name: "Go to Portal" }).getAttribute("href")).toBe("https://portal.example/login");
    expect(screen.queryByRole("button", { name: "Delete my account" })).toBeNull();
  });
});
