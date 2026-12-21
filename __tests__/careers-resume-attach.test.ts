import { describe, expect, it, vi } from "vitest";

import { attachScannedResume, discardScannedResume, prepareResumeScan, readScannedResume, scanResume } from "@/lib/careers/resume-scan";

const secret = "s3cret";
const suggestions = { summary: "Hi", workHistory: [], education: [], skills: [], certifications: [] };

function setup() {
  const files = { prepare: vi.fn().mockResolvedValue({ fileId: "f1", uploadUrl: "https://up" }), confirm: vi.fn().mockResolvedValue(undefined), link: vi.fn().mockResolvedValue(undefined) };
  const owned = new Set<string>();
  const store = {
    hasFile: vi.fn(async (_applicant: string, fileId: string) => owned.has(fileId)),
    pending: vi.fn(async (document: { fileId: string }) => { owned.add(document.fileId); return 7; }),
    markUsable: vi.fn().mockResolvedValue(undefined),
  };
  const removal = { remove: vi.fn().mockResolvedValue(undefined) };
  const gateway = { suggest: vi.fn().mockResolvedValue(suggestions) };
  return { files, store, removal, gateway };
}
const prepared = async (deps: ReturnType<typeof setup>, applicantId = "a") => {
  const ready = (await prepareResumeScan({ name: "cv.pdf", contentType: "application/pdf", size: 1000 }, { applicantId, secret, files: deps.files })) as { fileId: string; ticket: string };
  return { fileId: ready.fileId, name: "cv.pdf", contentType: "application/pdf", size: 1000, ticket: ready.ticket };
};

describe("résumé autofill that is kept for the profile", () => {
  it("only prepares PDF, JPG or PNG", async () => {
    const deps = setup();
    expect(await prepareResumeScan({ name: "cv.docx", contentType: "application/msword", size: 10 }, { applicantId: "a", secret, files: deps.files })).toHaveProperty("message");
    expect(deps.files.prepare).not.toHaveBeenCalled();
  });

  it("reads the résumé and keeps the file", async () => {
    const deps = setup();
    const resume = await prepared(deps);
    const outcome = await scanResume(resume, { applicantId: "a", secret, files: deps.files, gateway: deps.gateway });
    expect(outcome.ok).toBe(true);
    expect(deps.files.confirm).toHaveBeenCalledWith("f1");
    expect(deps.removal.remove).not.toHaveBeenCalled();
  });

  it("refuses a ticket made for another Applicant or for different details", async () => {
    const deps = setup();
    const resume = await prepared(deps, "someone-else");
    expect((await scanResume(resume, { applicantId: "a", secret, files: deps.files, gateway: deps.gateway })).ok).toBe(false);
    const mine = await prepared(deps);
    expect(await attachScannedResume({ ...mine, size: 5 }, { applicantId: "a", secret, store: deps.store, files: deps.files })).toBe("refused");
    expect(deps.store.pending).not.toHaveBeenCalled();
  });

  it("saves it as a confirmed Document once, however often it is attached", async () => {
    const deps = setup();
    const resume = await prepared(deps);
    expect(await attachScannedResume(resume, { applicantId: "a", secret, store: deps.store, files: deps.files })).toBe("attached");
    expect(await attachScannedResume(resume, { applicantId: "a", secret, store: deps.store, files: deps.files })).toBe("attached");
    expect(deps.store.pending).toHaveBeenCalledTimes(1);
    expect(deps.store.pending).toHaveBeenCalledWith({ applicantId: "a", fileId: "f1", name: "cv.pdf", contentType: "application/pdf", size: 1000 });
    expect(deps.files.link).toHaveBeenCalledWith("f1", 7);
    expect(deps.store.markUsable).toHaveBeenCalledWith(7, "a");
  });

  it("does nothing when no résumé was used", async () => {
    const deps = setup();
    expect(await attachScannedResume({ fileId: null, name: null, contentType: null, size: null, ticket: null }, { applicantId: "a", secret, store: deps.store, files: deps.files })).toBe("none");
    expect(readScannedResume({ fileId: "f", name: "n", contentType: "application/pdf", size: "12", ticket: "t" })?.size).toBe(12);
  });

  it("removes the file only with a valid ticket", async () => {
    const deps = setup();
    const resume = await prepared(deps);
    await discardScannedResume({ ...resume, ticket: "forged" }, { applicantId: "a", secret, removal: deps.removal });
    expect(deps.removal.remove).not.toHaveBeenCalled();
    await discardScannedResume(resume, { applicantId: "a", secret, removal: deps.removal });
    expect(deps.removal.remove).toHaveBeenCalledWith("f1");
  });
});
