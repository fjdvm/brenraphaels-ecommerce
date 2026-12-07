// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

const { saveOfferDetailsAction } = vi.hoisted(() => ({ saveOfferDetailsAction: vi.fn() }));
vi.mock("@/app/(careers)/careers/(portal)/applications/actions", () => ({ saveOfferDetailsAction }));

import { OfferDetailsForm } from "../app/(careers)/careers/_components/offer-details-form";
import { emptyOfferDetails } from "../lib/careers/offer-details";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Your details form", () => {
  test("says it is optional and shows saved answers on return", () => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={{ ...emptyOfferDetails, sex: "Female", sss: "3412345678", emergencyFirstName: "Maria", emergencyLastName: "Santos" }} />);
    expect(screen.getByText(/Optional, and you can still be hired without them/)).toBeTruthy();
    expect((screen.getByLabelText("Sex") as HTMLSelectElement).value).toBe("Female");
    expect((screen.getByLabelText("SSS number") as HTMLInputElement).value).toBe("34-1234567-8");
    expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Maria");
    expect((screen.getByLabelText("Middle name (optional)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Last name") as HTMLInputElement).value).toBe("Santos");
  });

  test.each([
    ["SSS number", "3412345678", "34-1234567-8"],
    ["PhilHealth number", "123456789012", "12-345678901-2"],
    ["Pag-IBIG MID", "123456789012", "1234-5678-9012"],
    ["TIN", "123456789", "123-456-789"],
    ["TIN", "123456789012", "123-456-789-012"],
  ])("%s adds its dashes as digits are typed (%s)", async (label, digits, shown) => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.type(screen.getByLabelText(label), digits);
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(shown);
  });

  test("a pasted number with dashes keeps its digits", async () => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.click(screen.getByLabelText("SSS number"));
    await userEvent.paste("34-1234567-8");
    expect((screen.getByLabelText("SSS number") as HTMLInputElement).value).toBe("34-1234567-8");
  });

  test("letters are rejected with a message and not stripped", async () => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.type(screen.getByLabelText("TIN"), "12a");
    expect((screen.getByLabelText("TIN") as HTMLInputElement).value).toBe("12a");
    expect(await screen.findByText("TIN can only contain digits.")).toBeTruthy();
    expect(screen.getByLabelText("TIN").getAttribute("aria-invalid")).toBe("true");
  });

  test("Relationship is a dropdown of the ten HRMS options, in order, with a placeholder", () => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    const select = screen.getByLabelText("Relationship") as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect([...select.options].map((option) => option.textContent)).toEqual(["Choose a relationship", "Spouse", "Partner", "Parent", "Child", "Sibling", "Grandparent", "Relative", "Guardian", "Friend", "Other"]);
    expect(select.value).toBe("");
  });

  test("a saved relationship is preselected; an older free-text one shows unselected", () => {
    render(<OfferDetailsForm referenceNumber="REF-1" initial={{ ...emptyOfferDetails, emergencyRelationship: "Sibling" }} />);
    expect((screen.getByLabelText("Relationship") as HTMLSelectElement).value).toBe("Sibling");
    cleanup();
    render(<OfferDetailsForm referenceNumber="REF-1" initial={{ ...emptyOfferDetails, emergencyRelationship: "Mother" }} />);
    expect((screen.getByLabelText("Relationship") as HTMLSelectElement).value).toBe("");
  });

  test("submits what was typed, with the reference number, through the save action", async () => {
    saveOfferDetailsAction.mockResolvedValue({ ok: true });
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.type(screen.getByLabelText("PhilHealth number"), "123456789012");
    await userEvent.type(screen.getByLabelText("Mobile number"), "09171234567");
    await userEvent.selectOptions(screen.getByLabelText("Civil status"), "Married");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(saveOfferDetailsAction).toHaveBeenCalledTimes(1));
    const sent = Object.fromEntries(saveOfferDetailsAction.mock.calls[0][0] as FormData);
    expect(sent).toMatchObject({ referenceNumber: "REF-1", philhealth: "12-345678901-2", emergencyMobile: "09171234567", civilStatus: "Married", sss: "" });
    expect(await screen.findByText(/Your details are saved/)).toBeTruthy();
  });

  test("shows an older First-name-only answer with the Last name empty and editable", async () => {
    saveOfferDetailsAction.mockResolvedValue({ ok: true });
    render(<OfferDetailsForm referenceNumber="REF-1" initial={{ ...emptyOfferDetails, emergencyFirstName: "Marites Torres" }} />);
    expect((screen.getByLabelText("First name") as HTMLInputElement).value).toBe("Marites Torres");
    await userEvent.type(screen.getByLabelText("Last name"), "Reyes");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(saveOfferDetailsAction).toHaveBeenCalledTimes(1));
    expect(Object.fromEntries(saveOfferDetailsAction.mock.calls[0][0] as FormData)).toMatchObject({ emergencyFirstName: "Marites Torres", emergencyMiddleName: "", emergencyLastName: "Reyes" });
  });

  test("shows field errors and the refusal message, keeping what was typed", async () => {
    saveOfferDetailsAction.mockResolvedValue({ ok: false, message: "Check the highlighted answers and try again.", errors: { sss: "Enter a valid SSS number (10 digits)" } });
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.type(screen.getByLabelText("SSS number"), "12");
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("Enter a valid SSS number (10 digits)")).toBeTruthy();
    expect(screen.getByText("Check the highlighted answers and try again.")).toBeTruthy();
    expect((screen.getByLabelText("SSS number") as HTMLInputElement).value).toBe("12");
    expect(screen.getByLabelText("SSS number").getAttribute("aria-invalid")).toBe("true");
  });

  test("an unexpected failure says to try again", async () => {
    saveOfferDetailsAction.mockRejectedValue(new Error("network"));
    render(<OfferDetailsForm referenceNumber="REF-1" initial={emptyOfferDetails} />);
    await userEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("We couldn't save your details. Try again.")).toBeTruthy();
  });
});
