// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getLoadingSnapshot } from "@/lib/loading-bar/store";
import { putWithProgress } from "@/lib/loading-bar/upload";

/** Stands in for the browser's XMLHttpRequest: the test drives progress and the answer. */
class FakeUpload {
  static last: FakeUpload;
  method = ""; url = ""; headers: Record<string, string> = {}; body: unknown = null;
  status = 0; responseURL = "";
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() { FakeUpload.last = this; }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: unknown) { this.body = body; }
  abort() { this.onabort?.(); }
  progress(loaded: number, total: number) { this.upload.onprogress?.({ lengthComputable: true, loaded, total }); }
  answer(status: number, responseURL = this.url) { this.status = status; this.responseURL = responseURL; this.onload?.(); }
}

const URL_ = "https://storage.example/signed/abc";
const file = new Blob([new Uint8Array(1000)], { type: "image/jpeg" });

beforeEach(() => { vi.stubGlobal("XMLHttpRequest", FakeUpload); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("uploading with real progress", () => {
  it("PUTs the file with its type and moves the top bar with the bytes sent", async () => {
    const seen: number[] = [];
    const done = putWithProgress(URL_, file, { contentType: "image/jpeg", onProgress: (loaded) => seen.push(loaded) });
    const xhr = FakeUpload.last;
    expect([xhr.method, xhr.url, xhr.headers["Content-Type"], xhr.body]).toEqual(["PUT", URL_, "image/jpeg", file]);
    expect(getLoadingSnapshot().pending).toBe(1);

    xhr.progress(250, 1000);
    expect(getLoadingSnapshot().progress).toBe(0.25);
    xhr.progress(800, 1000);
    expect(getLoadingSnapshot().progress).toBe(0.8);

    xhr.answer(200);
    await expect(done).resolves.toEqual({ ok: true, status: 200 });
    expect(seen).toEqual([250, 800, 1000]);
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("several files fill one bar", async () => {
    const done = putWithProgress(URL_, file, { contentType: "image/jpeg", share: { before: 1000, total: 4000 } });
    FakeUpload.last.progress(1000, 1000);
    expect(getLoadingSnapshot().progress).toBe(0.5);
    FakeUpload.last.answer(200);
    await done;
  });

  it("says a refused upload was not ok, and the bar ends", async () => {
    const done = putWithProgress(URL_, file, { contentType: "image/jpeg" });
    FakeUpload.last.answer(403);
    await expect(done).resolves.toEqual({ ok: false, status: 403 });
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("refuses a signed address that redirects", async () => {
    const done = putWithProgress(URL_, file, { contentType: "image/jpeg" });
    FakeUpload.last.answer(200, "https://elsewhere.example/x");
    await expect(done).rejects.toThrow("redirected");
    expect(getLoadingSnapshot().pending).toBe(0);
  });

  it("rejects on a network failure, and the bar ends", async () => {
    const done = putWithProgress(URL_, file, { contentType: "image/jpeg" });
    FakeUpload.last.onerror?.();
    await expect(done).rejects.toThrow();
    expect(getLoadingSnapshot().pending).toBe(0);
  });
});

describe("a Return with several files", () => {
  it("sends each file with its share of one bar, then submits the Return", async () => {
    const { submitReturn } = await import("@/lib/returns/return-client");
    const photo = (size: number) => new File([new Uint8Array(size)], "p.jpg", { type: "image/jpeg" });
    const send = vi.fn(async (url: string | URL | Request) => String(url).endsWith("/uploads")
      ? Response.json({ uploadUrl: URL_, uploadToken: "t" })
      : Response.json({ number: "R-1" }));
    const put = vi.fn(async () => ({ ok: true, status: 200 }));
    const result = await submitReturn({
      orderId: 7, orderLineIds: [1], reason: "damaged", note: "", preferredResolution: "refund", lotCodes: { 1: "BR-1" }, expiryDate: "2026-12-20",
      photos: [photo(100), photo(300)], video: new File([new Uint8Array(600)], "v.mp4", { type: "video/mp4" }),
    } as Parameters<typeof submitReturn>[0], send as unknown as typeof fetch, put);
    expect(result).toEqual({ ok: true, number: "R-1" });
    expect(put.mock.calls.map((call) => (call as unknown as [string, Blob, { share: unknown }])[2].share)).toEqual([
      { before: 0, total: 1000 }, { before: 100, total: 1000 }, { before: 400, total: 1000 },
    ]);
    expect(getLoadingSnapshot().pending).toBe(0);
  });
});
