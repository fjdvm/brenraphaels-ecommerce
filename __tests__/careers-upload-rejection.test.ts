import { describe, expect, test, vi } from "vitest";
import { gatewayDocumentFiles } from "@/lib/careers/document-files";
import { refusalFor, refusalState, scannerBusyMessage, UploadRefused, uploadRejectedFallback } from "@/lib/careers/upload-rejection";
import { confirmApplicantDocument } from "@/lib/careers/documents";
import { FakeDocumentFiles } from "./fake-document-files";

const reasons = ["type-mismatch", "malware", "unsafe-pdf", "encrypted-pdf", "unsafe-office-file", "not-text", "unreadable-image", "image-too-large"];
const technical = /type-mismatch|malware|unsafe-|encrypted-|not-text|unreadable-|too-large|scanner-unavailable|Eicar|Sig|422|503/i;

function storageAnswering(status: number, body: unknown) {
  return gatewayDocumentFiles({ baseUrl: "https://gateway.test", callerKey: "caller", fetch: vi.fn().mockResolvedValue(Response.json(body, { status })) });
}

describe("a rejected upload says why, in plain words", () => {
  test.each(reasons)("%s gets its own message with no code or technical detail", async (reason) => {
    const error = await storageAnswering(422, { error: "The uploaded file was found to contain malware Eicar-Signature", reason }).confirm("file-1").catch((caught) => caught);
    expect(error).toBeInstanceOf(UploadRefused);
    expect(error.retryable).toBe(false);
    expect(error.message).not.toMatch(technical);
    expect(error.message).not.toBe(uploadRejectedFallback);
  });

  test("every reason has a different message", () => {
    const messages = reasons.map((reason) => refusalFor(422, reason)!.message);
    expect(new Set(messages).size).toBe(reasons.length);
  });

  test("an unknown or missing reason still gets a plain message", () => {
    expect(refusalFor(422, "something-new")?.message).toBe(uploadRejectedFallback);
    expect(refusalFor(422, undefined)?.message).toBe(uploadRejectedFallback);
    expect(refusalFor(422, "something-new")?.message).not.toMatch(technical);
  });

  test("a 422 whose body is not JSON still refuses without leaking it", async () => {
    const files = gatewayDocumentFiles({ baseUrl: "https://gateway.test", callerKey: "caller", fetch: vi.fn().mockResolvedValue(new Response("<html>nginx 422 resume.pdf</html>", { status: 422 })) });
    const error = await files.confirm("file-1").catch((caught) => caught);
    expect(error.message).toBe(uploadRejectedFallback);
  });
});

describe("a busy scanner asks the person to try again", () => {
  test("503 scanner-unavailable is a retryable refusal", async () => {
    const error = await storageAnswering(503, { error: "The malware scanner is unavailable; try again shortly", reason: "scanner-unavailable" }).confirm("file-1").catch((caught) => caught);
    expect(error).toBeInstanceOf(UploadRefused);
    expect(error.retryable).toBe(true);
    expect(error.message).toBe(scannerBusyMessage);
    expect(error.message).not.toMatch(technical);
  });

  test("a 503 without that reason stays the generic retryable failure", async () => {
    const error = await storageAnswering(503, {}).confirm("file-1").catch((caught) => caught);
    expect(error).not.toBeInstanceOf(UploadRefused);
    expect(error.message).toContain("Try again");
  });

  test("the retry confirms the same file once the scanner is back", async () => {
    const files = new FakeDocumentFiles();
    const store = { find: vi.fn().mockResolvedValue({ fileId: "file-1", confirmedAt: null }), markUsable: vi.fn() };
    const original = files.confirm.bind(files);
    const { fileId } = await files.prepare({ name: "resume.pdf", contentType: "application/pdf", size: 10 });
    files.confirm = vi.fn().mockRejectedValueOnce(new UploadRefused(scannerBusyMessage, true)).mockImplementation(original);
    const deps = { applicantId: "a1", store: store as never, files };
    await expect(confirmApplicantDocument(1, deps)).rejects.toThrow(scannerBusyMessage);
    expect(store.markUsable).not.toHaveBeenCalled();
    await confirmApplicantDocument(1, deps);
    expect(store.markUsable).toHaveBeenCalledWith(1, "a1");
    expect(files.files.get(fileId)?.confirmed).toBe(true);
  });
});

describe("what a Server Action returns", () => {
  test("a rejection tells the form to ask for another file; a busy scanner keeps the file for Retry", () => {
    expect(refusalState(refusalFor(422, "encrypted-pdf"))).toEqual({ message: refusalFor(422, "encrypted-pdf")!.message, rejected: true });
    expect(refusalState(refusalFor(503, "scanner-unavailable"))).toEqual({ message: scannerBusyMessage, rejected: false });
  });
  test("any other error is not passed through", () => {
    expect(refusalState(new Error("connect ECONNREFUSED 10.0.0.4:3310"))).toBeNull();
    expect(refusalState("nope")).toBeNull();
  });
});
