// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { suggestFromResume, submitApplicantProfile } = vi.hoisted(() => ({ suggestFromResume: vi.fn(), submitApplicantProfile: vi.fn() }));
vi.mock("@/app/(careers)/careers/(portal)/profile/resume-suggest-action", () => ({ suggestFromResume }));
vi.mock("@/app/(careers)/careers/(portal)/profile/actions", () => ({ submitApplicantProfile, prepareApplicantDocumentUpload: vi.fn(), confirmApplicantDocumentUpload: vi.fn() }));
vi.mock("@/app/(careers)/careers/(portal)/profile/job-alerts-toggle", () => ({ JobAlertsToggle: () => null }));

import { ApplicantProfileForm } from "@/app/(careers)/careers/(portal)/profile/applicant-profile-form";
import { resumeConsentLine } from "@/app/(careers)/careers/(portal)/profile/resume-suggest";

const profile = { fullName: "Mylene Santos", phone: "09171234567", location: "", summary: "", skills: "Baking", education: [], workHistory: [{ employer: "Mang Inasal", title: "Server", startedOn: "2020-01", endedOn: null, description: "Mine" }] };
const resume = { id: 1, name: "CV.pdf", contentType: "application/pdf", size: 10 };
const suggestions = {
  workHistory: [{ employer: "Jollibee", jobTitle: "Cashier", started: "2022-01", ended: "2023-06", description: "Handled orders." }, { employer: "Mang Inasal", jobTitle: "Server", started: "2020-01", ended: null, description: "Theirs" }],
  education: [{ school: "PUP", qualification: "BS Accountancy", fieldOfStudy: null, started: null, completed: "2020-03" }],
  skills: ["Cash handling"], certifications: ["Food Handler Certificate"],
};
const renderForm = (over: { profile?: typeof profile | undefined; documents?: typeof resume[] } = {}) =>
  render(<ApplicantProfileForm heading="Your profile" fullName="Mylene Santos" profile={"profile" in over ? over.profile : profile} documents={over.documents ?? [resume]} />);
const button = () => screen.queryByRole("button", { name: "Suggest from my résumé" });

beforeEach(() => { suggestFromResume.mockReset().mockResolvedValue({ suggestions }); submitApplicantProfile.mockReset(); });
afterEach(cleanup);

describe("Suggest from my résumé", () => {
  test("shows the button and the consent line only once a résumé is uploaded and the profile is saved", () => {
    renderForm({ profile: undefined });
    expect(button()).toBeNull();
    cleanup();
    renderForm({ documents: [{ ...resume, name: "Letter.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }] });
    expect(button()).toBeNull();
    cleanup();
    renderForm({ documents: [] });
    expect(button()).toBeNull();
    expect(screen.queryByText(resumeConsentLine)).toBeNull();
    cleanup();
    renderForm();
    expect(button()).toBeTruthy();
    expect(screen.getByText(resumeConsentLine)).toBeTruthy();
  });

  test("fills an empty Professional summary with a tagged suggestion, never replaces one already written, and discards it again", async () => {
    const user = userEvent.setup();
    const summary = "I am a cashier with five years of retail experience.";
    suggestFromResume.mockResolvedValue({ suggestions: { ...suggestions, summary } });
    renderForm();
    const box = () => screen.getByLabelText("Professional summary") as HTMLTextAreaElement;
    await user.click(button()!);
    expect(await screen.findByDisplayValue(summary)).toBeTruthy();
    expect(screen.getAllByText("Suggested from your résumé")).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Discard suggestions" }));
    expect(box().value).toBe("");
    cleanup();
    renderForm({ profile: { ...profile, summary: "Mine already." } });
    await user.click(button()!);
    expect(await screen.findByDisplayValue("Jollibee")).toBeTruthy();
    expect(box().value).toBe("Mine already.");
  });

  test("adds tagged, editable suggestions without touching what is filled in, the identity fields, or saving anything", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(button()!);
    expect(await screen.findAllByText("Suggested from your résumé")).toHaveLength(2); // one work entry, one education entry
    expect(screen.getByDisplayValue("Jollibee")).toBeTruthy();
    expect(screen.getByDisplayValue("PUP")).toBeTruthy();
    expect(screen.getByDisplayValue("Mine")).toBeTruthy(); // their own description wins; the repeated entry is not added again
    expect(screen.queryByDisplayValue("Theirs")).toBeNull();
    expect(screen.getByText("Cash handling")).toBeTruthy();
    expect(screen.getByText("Food Handler Certificate")).toBeTruthy();
    expect(screen.getByDisplayValue("Mylene Santos")).toBeTruthy();
    expect(screen.getByDisplayValue("09171234567")).toBeTruthy();
    await user.type(screen.getByDisplayValue("Jollibee"), " Foods"); // editable
    expect(screen.getByDisplayValue("Jollibee Foods")).toBeTruthy();
    expect(submitApplicantProfile).not.toHaveBeenCalled();
  });

  test("keeps what they typed before asking, then Discard suggestions removes every suggestion in one click", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(screen.getByDisplayValue("Mang Inasal"), " Branch 2");
    await user.click(button()!);
    await screen.findAllByText("Suggested from your résumé");
    await user.click(screen.getByRole("button", { name: "Discard suggestions" }));
    expect(screen.queryByText("Suggested from your résumé")).toBeNull();
    expect(screen.queryByDisplayValue("Jollibee")).toBeNull();
    expect(screen.queryByDisplayValue("PUP")).toBeNull();
    expect(screen.queryByText("Cash handling")).toBeNull();
    expect(screen.queryByText("Food Handler Certificate")).toBeNull();
    expect(screen.getByDisplayValue("Mang Inasal Branch 2")).toBeTruthy();
    expect(screen.getByText("Baking")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Discard suggestions" })).toBeNull();
  });

  test("when suggestions are not available the form stays as it was with one plain line", async () => {
    suggestFromResume.mockResolvedValue({ message: "Suggestions aren't available right now. You can fill in your profile yourself." });
    const user = userEvent.setup();
    renderForm();
    await user.click(button()!);
    expect(await screen.findByText("Suggestions aren't available right now. You can fill in your profile yourself.")).toBeTruthy();
    expect(screen.queryByText("Suggested from your résumé")).toBeNull();
    expect(screen.getByDisplayValue("Mang Inasal")).toBeTruthy();
    expect(within(document.body).getByRole("button", { name: "Save profile" })).toBeTruthy();
  });

  test("a failing request does not break the form either", async () => {
    suggestFromResume.mockRejectedValue(new Error("network"));
    const user = userEvent.setup();
    renderForm();
    await user.click(button()!);
    expect(await screen.findByText(/aren't available right now/)).toBeTruthy();
  });
});
