import { describe, expect, test, vi } from "vitest";

import { refusalFor, refusalState } from "@/lib/careers/upload-rejection";
import { hrmsOfferDocumentGateway, prepareOfferDocument, submitOfferDocument, type RequestedDocuments } from "@/lib/careers/offer-documents";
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

  test("refuses a Document that is not requested", async () => {
    const files = fakeFiles();
    await expect(prepareOfferDocument({ ...target, file: pdf }, { files, requested: async () => null })).rejects.toThrow();
    expect(files.prepare).not.toHaveBeenCalled();
  });

  test("a Submitted Document can be replaced: file-storage gives a place for the new file", async () => {
    const files = fakeFiles();
    expect(await prepareOfferDocument({ ...target, file: pdf }, { files, requested: async () => requested("Submitted") })).toEqual({ fileId: "file-1", uploadUrl: "https://signed.test/u" });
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

  test("a refused file keeps its plain message, is never sent to HRMS, and a busy scanner can retry", async () => {
    const gateway = { submit: vi.fn() };
    const files = fakeFiles();
    files.confirm = vi.fn().mockRejectedValueOnce(refusalFor(422, "encrypted-pdf")).mockRejectedValueOnce(refusalFor(503, "scanner-unavailable")).mockResolvedValue(undefined);
    const deps = { files, gateway, requested: async () => requested() };
    const rejected = await submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, deps).catch((error) => error);
    expect(refusalState(rejected)).toEqual({ message: expect.stringContaining("password"), rejected: true });
    const busy = await submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, deps).catch((error) => error);
    expect(refusalState(busy)?.rejected).toBe(false);
    expect(gateway.submit).not.toHaveBeenCalled();
    await submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, deps);
    expect(gateway.submit).toHaveBeenCalledTimes(1);
  });
  test("tells HRMS nothing for a Document HRMS does not list", async () => {
    const gateway = { submit: vi.fn() };
    await expect(submitOfferDocument({ ...target, fileId: "file-1", fileName: "nbi.pdf" }, { files: fakeFiles(), gateway, requested: async () => null })).rejects.toThrow();
    expect(gateway.submit).not.toHaveBeenCalled();
  });
  test("replacing a Submitted Document sends the new file to HRMS", async () => {
    const gateway = { submit: vi.fn() };
    await submitOfferDocument({ ...target, fileId: "file-2", fileName: "nbi-new.pdf" }, { files: fakeFiles(), gateway, requested: async () => requested("Submitted") });
    expect(gateway.submit).toHaveBeenCalledWith(expect.objectContaining({ type: "nbi", fileId: "file-2" }));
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

  test.each([[503], [409]])("a %s answer is a failure", async (status) => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: "x" }, { status }));
    await expect(hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: send }).submit(input)).rejects.toThrow("Try again");
  });

  test("an unreachable HRMS is a retryable failure, and missing configuration sends nothing", async () => {
    await expect(hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: vi.fn().mockRejectedValue(new TypeError("fetch failed")) }).submit(input)).rejects.toThrow("Try again");
    const send = vi.fn();
    await expect(hrmsOfferDocumentGateway({ baseUrl: undefined, callerKey: "key", fetch: send }).submit(input)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  test.each([
    ["locked", "already been checked"],
    ["closed", "closed"],
    ["forfeited", "ended"],
    ["declined", "declined"],
    ["withdrawn", "withdrawn"],
  ])("HRMS refusing with %s gives a plain reason and no raw code", async (code, text) => {
    const send = vi.fn().mockResolvedValue(Response.json({ error: code, message: "Internal detail resume.pdf" }, { status: 409 }));
    const error = await hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: send }).submit(input).catch((caught) => caught);
    expect(error.message).toContain(text);
    expect(error.message).not.toMatch(new RegExp(`${code}$|resume\\.pdf|Internal`));
    expect(refusalState(error)?.rejected).toBe(true);
  });

  test("HRMS being down or answering oddly stays the retryable failure", async () => {
    for (const response of [new Response("<html>", { status: 502 }), Response.json({ error: "something-new" }, { status: 409 }), Response.json({}, { status: 503 })]) {
      await expect(hrmsOfferDocumentGateway({ baseUrl: "https://hrms.test", callerKey: "key", fetch: vi.fn().mockResolvedValue(response) }).submit(input)).rejects.toThrow("Try again");
    }
  });
});
