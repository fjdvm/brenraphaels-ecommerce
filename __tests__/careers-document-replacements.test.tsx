import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { ApplicationDocuments } from "../app/(careers)/careers/_components/application-documents";
import type { RequiredDocument } from "../lib/careers/application-offer";
import { readReplacementRequests, reasonText, withReplacements } from "../lib/careers/document-replacements";

const database = (rows: unknown[] | Error) => ({ execute: rows instanceof Error ? vi.fn().mockRejectedValue(rows) : vi.fn().mockResolvedValue({ rows }) }) as never;
const row = (overrides: Record<string, unknown> = {}) => ({
  document_type: "nbi", reason: "unreadable", reason_detail: null, message: null, due_date: "2026-12-20", status: "open", resolved_at: null, ...overrides,
});
const submitted = (type: string, name = "NBI clearance"): RequiredDocument & { type: string } => ({ type, name, hint: "Not older than 6 months", status: "Submitted" });

describe("reading HR's requests for a new file", () => {
  test("an open request carries its reason, message and due date", async () => {
    const state = await readReplacementRequests(database([row({ message: "Please scan it flat." })]), 7);
    expect(state.open.get("nbi")).toEqual({ reason: "The file could not be read", message: "Please scan it flat.", dueDate: "2026-12-20" });
    expect(state.resubmitted.size).toBe(0);
  });

  test("Other shows the sentence HR typed", () => {
    expect(reasonText("other", "The photo is cropped")).toBe("The photo is cropped");
    expect(reasonText("other", null)).toBe("HR asked for a new file");
    for (const reason of ["unreadable", "wrong-document", "expired", "incomplete"]) expect(reasonText(reason, null)).toMatch(/ /);
    expect(reasonText("wrong-document", null)).not.toContain("wrong-document");
  });

  test("an answered request shows its Resubmitted day in Manila time and is no longer open", async () => {
    const state = await readReplacementRequests(database([row({ status: "resubmitted", resolved_at: "2026-12-10T17:30:00Z" })]), 7);
    expect(state.open.size).toBe(0);
    expect(state.resubmitted.get("nbi")).toBe("2026-12-11");
  });

  test("a newer request after an answered one is open again, and the old answer is dropped", async () => {
    const state = await readReplacementRequests(database([row({ status: "resubmitted", resolved_at: "2026-12-10T01:00:00Z" }), row({ reason: "expired" })]), 7);
    expect(state.open.get("nbi")?.reason).toBe("The document has expired");
    expect(state.resubmitted.has("nbi")).toBe(false);
  });

  test("reads as none until HRMS has created the table, and other failures are not hidden", async () => {
    const missing = Object.assign(new Error('relation "hrms_document_replacement_requests" does not exist'), { code: "42P01" });
    const state = await readReplacementRequests(database(missing), 7);
    expect(state.open.size + state.resubmitted.size).toBe(0);
    await expect(readReplacementRequests(database(new Error("connection lost")), 7)).rejects.toThrow("connection lost");
  });
});

describe("the Documents card", () => {
  const referenceNumber = "BR-APP-0412";
  const state = (open: Array<[string, { reason: string; message: string | null; dueDate: string }]> = [], resubmitted: Array<[string, string]> = []) => ({ open: new Map(open), resubmitted: new Map(resubmitted) });
  const render = (documents: RequiredDocument[]) => renderToStaticMarkup(<ApplicationDocuments documents={[]} required={documents} referenceNumber={referenceNumber} />);

  test("only a document with an open request shows reason, message and due date", () => {
    const markup = render(withReplacements([submitted("nbi"), submitted("sss", "SSS number")], state([["nbi", { reason: "The file could not be read", message: "Please scan it flat.", dueDate: "2026-12-20" }]])));
    expect(markup).toContain("HR asked for a new file, due 20 Dec");
    expect(markup).toContain("The file could not be read");
    expect(markup).toContain("Please scan it flat.");
    expect(markup.match(/HR asked for a new file/g)).toHaveLength(1);
    expect(markup).toContain('aria-label="Upload new file NBI clearance"');
  });

  test("an answered request shows Resubmitted with the date", () => {
    const markup = render(withReplacements([submitted("nbi")], state([], [["nbi", "2026-12-11"]])));
    expect(markup).toContain("Resubmitted 11 Dec");
    expect(markup).not.toContain("HR asked for a new file");
  });

  test("an uploaded document gets Replace, and no file name or earlier file is shown", () => {
    const markup = render(withReplacements([submitted("nbi")], state()));
    expect(markup).toContain('aria-label="Replace NBI clearance"');
    expect(markup).not.toMatch(/\.pdf|previous file|old file/i);
  });

  test("a document still to upload keeps Upload and gets no Replace", () => {
    const markup = render(withReplacements([{ type: "nbi", name: "NBI clearance", status: "To upload" }], state()));
    expect(markup).toContain('aria-label="Upload NBI clearance"');
    expect(markup).not.toContain("Replace");
  });

  test("a read-only checklist (Hired) offers neither Upload nor Replace", () => {
    const markup = renderToStaticMarkup(<ApplicationDocuments documents={[{ id: 1, name: "NBI clearance", contentType: "application/pdf", size: 1 } as never]} referenceNumber={referenceNumber} />);
    expect(markup).not.toContain("<button");
  });

  test("containers stay square", () => {
    const markup = render(withReplacements([submitted("nbi")], state([["nbi", { reason: "x", message: null, dueDate: "2026-12-20" }]])));
    expect(markup.match(/role="note"[^>]*class="[^"]*"/)?.[0]).not.toMatch(/rounded(?!-full)/);
  });
});
