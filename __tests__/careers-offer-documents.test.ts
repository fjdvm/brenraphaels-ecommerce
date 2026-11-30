import { describe, expect, test, vi } from "vitest";

import { hrmsOfferDocumentGateway, hrmsOfferDocumentsConfigured, OfferDocumentRefusal, prepareOfferDocument, submitOfferDocument, type RequestedDocuments } from "@/lib/careers/offer-documents";
import type { DocumentFiles } from "@/lib/careers/document-files";

const requested = (status: "To upload" | "Submitted" = "To upload"): RequestedDocuments => ({
  offerId: 7,
  documents: [{ type: "nbi", name: "NBI clearance", status, dueDate: "2026-11-20" }],
});
const fakeFiles = (): DocumentFiles => ({
  prepare: vi.fn().mockResolvedValue({ fileId: "file-1", uploadUrl: "https://signed.test/u" }),
  confirm: vi.fn().mockResolvedValue(undefined),
  link: vi.fn(),
  viewUrl: vi.fn(),
});
const pdf = { name: "nbi.pdf", contentType: "application/pdf", size: 1000 };
const target = { applicantId: "app-1", referenceNumber: "BR-APP-1", type: "nbi" };

describe("preparing an Offer document", () => {
  test("asks file-storage for a place only for a Requested Document", async () => {
    const files = fakeFiles();
    const found = await prepareOfferDocument({ ...target, file: pdf }, { files, requested: async () => requested() });
    expect(found).toEqual({ fileId: "file-1", uploadUrl: "https://signed.test/u" });
  });

  test.each([
    ["a Word file", { ...pdf, name: "nbi.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, "PDF, JPG or PNG"],
    ["an oversize file", { ...pdf, size: 11 * 1024 * 1024 }, "10 MB"],
  ])("rejects %s before anything is sent", async (_name, file, message) => {
    const files = fakeFiles();
    await expect(prepareOfferDocument({ ...target, file }, { files, requested: async () => requested() })).rejects.toThrow(message);
    expect(files.prepare).not.toHaveBeenCalled();
  });

  test.each([
    ["not requested", null],
    ["already submitted", requested("Submitted")],
  ])("refuses a Document that is %s", async (_name, found) => {
    const files = fakeFiles();
    await expect(prepareOfferDocument({ ...target, file: pdf }, { files, requested: async () => found })).rejects.toThrow();
    expect(files.prepare).not.toHaveBeenCalled();
  });

  test("refuses an unknown type", async () => {
    await expect(prepareOfferDocument({ ...target, type: "passport", file: pdf }, { files: fakeFiles(), requested: async () => requested() })).rejects.toThrow("valid Document");
  });
});

describe("submitting an Offer document", () => {
  test("confirms the file then tells HRMS the type and file id", async () => {
    const files = fakeFiles();
    const gateway = { submit: vi.fn().mockResolvedValue(undefined) };
    await submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, { files, gateway, requested: async () => requested() });
    expect(files.confirm).toHaveBeenCalledWith("file-1");
    expect(gateway.submit).toHaveBeenCalledWith({ offerId: 7, applicantId: "app-1", type: "nbi", fileId: "file-1", fileName: "nbi.pdf" });
  });

  test("a failed HRMS call surfaces so the row stays Requested", async () => {
    const gateway = { submit: vi.fn().mockRejectedValue(new Error("down")) };
    await expect(submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, { files: fakeFiles(), gateway, requested: async () => requested() })).rejects.toThrow("down");
  });

  test("tells HRMS nothing for a Document that is not Requested", async () => {
    const gateway = { submit: vi.fn() };
    await expect(submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, { files: fakeFiles(), gateway, requested: async () => requested("Submitted") })).rejects.toThrow();
    expect(gateway.submit).not.toHaveBeenCalled();
  });
});

describe("HRMS gateway", () => {
  const input = { offerId: 7, applicantId: "app-1", type: "nbi" as const, fileId: "file-1", fileName: "nbi.pdf" };

  test("posts to the Offer's documents route with the Careers caller key", async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    await hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test/", callerKey: "key", fetch: send }).submit(input);
    expect(send.mock.calls[0][0]).toBe("https://hrms.test/api/careers/offers/7/documents");
    expect(send.mock.calls[0][1]!.headers).toEqual({ Authorization: "Bearer key", "Content-Type": "application/json" });
    expect(JSON.parse(send.mock.calls[0][1]!.body as string)).toEqual({ applicantId: "app-1", type: "nbi", fileId: "file-1", fileName: "nbi.pdf" });
  });

  test.each([[503], [401]])("a %s answer is a retryable failure and its status is logged", async (status) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn().mockResolvedValue(Response.json({ error: "x", message: "Something went wrong." }, { status }));
    const failure = await hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: send }).submit(input).catch((error) => error);
    expect(failure).not.toBeInstanceOf(OfferDocumentRefusal);
    expect(failure.message).toContain("Try again");
    expect(log).toHaveBeenCalledWith("HRMS did not accept an Offer document", status);
    log.mockRestore();
  });

  test.each([[409, "This offer was declined, so documents can no longer be submitted."], [404, "No such offer for this applicant."]])("a %s refusal shows HRMS's own words", async (status, message) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn().mockResolvedValue(Response.json({ error: "declined", message }, { status }));
    const failure = await hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: send }).submit(input).catch((error) => error);
    expect(failure).toBeInstanceOf(OfferDocumentRefusal);
    expect(failure.message).toBe(message);
    expect(failure.status).toBe(status);
    log.mockRestore();
  });

  test("a refusal without a readable message falls back to the retry message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn().mockResolvedValue(new Response("not json", { status: 409 }));
    await expect(hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: send }).submit(input)).rejects.toThrow("Try again");
    log.mockRestore();
  });

  test("an unreachable HRMS is a retryable failure, and missing configuration sends nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: vi.fn().mockRejectedValue(new TypeError("fetch failed")) }).submit(input)).rejects.toThrow("Try again");
    const send = vi.fn();
    await expect(hrmsOfferDocumentGateway({ baseUrl: undefined, callerKey: "key", fetch: send }).submit(input)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("HRMS configuration", () => {
  test("uploads need both the HRMS address and the Careers Caller key", () => {
    expect(hrmsOfferDocumentsConfigured({ HRMS_URL: "https://hrms.test", CAREERS_CALLER_KEY: "key" })).toBe(true);
    expect(hrmsOfferDocumentsConfigured({ HRMS_URL: "https://hrms.test" })).toBe(false);
    expect(hrmsOfferDocumentsConfigured({ CAREERS_CALLER_KEY: "key" })).toBe(false);
    expect(hrmsOfferDocumentsConfigured({ HRMS_URL: "  ", CAREERS_CALLER_KEY: "key" })).toBe(false);
    expect(hrmsOfferDocumentsConfigured({})).toBe(false);
  });
});
