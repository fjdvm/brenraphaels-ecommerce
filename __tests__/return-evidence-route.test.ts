import { beforeEach, describe, expect, test, vi } from "vitest";

const { currentVisitor, listCustomerReturns, viewUrl } = vi.hoisted(() => ({
  currentVisitor: vi.fn(), listCustomerReturns: vi.fn(), viewUrl: vi.fn(),
}));

vi.mock("@/lib/customer/current-visitor", () => ({ currentVisitor }));
vi.mock("@/lib/db", () => ({ getDatabase: vi.fn() }));
vi.mock("@/lib/returns/customer-reads", () => ({ listCustomerReturns }));
vi.mock("@/lib/support/ticket-files", () => ({ gatewayTicketFiles: () => ({ viewUrl }) }));

import { GET } from "@/app/api/returns/[id]/evidence/[fileId]/route";

const request = new Request("http://localhost/api/returns/4/evidence/photo-1");
const context = (id: string, fileId: string) => ({ params: Promise.resolve({ id, fileId }) }) as never;

describe("Return evidence route", () => {
  beforeEach(() => {
    currentVisitor.mockReset().mockResolvedValue({ state: "customer", customer: { userId: "customer-1" } });
    listCustomerReturns.mockReset().mockResolvedValue([
      { id: 4, photoFileIds: ["photo-1", "photo-2"], videoFileId: "video-1" },
      { id: 5, photoFileIds: ["photo-5"], videoFileId: null },
    ]);
    viewUrl.mockReset().mockImplementation(async (fileId: string) => `https://files.test/${fileId}?signature=short`);
  });

  test.each(["photo-2", "video-1"])("sends the owner to a short-lived address for %s", async (fileId) => {
    const response = await GET(request, context("4", fileId));

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`https://files.test/${fileId}?signature=short`);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(listCustomerReturns).toHaveBeenCalledWith(undefined, "customer-1");
  });

  test.each([
    ["another Return's File", "4", "photo-5"],
    ["another Customer's Return", "9", "photo-1"],
    ["a bad id", "x", "photo-1"],
  ])("404s for %s", async (_name, id, fileId) => {
    expect((await GET(request, context(id, fileId))).status).toBe(404);
    expect(viewUrl).not.toHaveBeenCalled();
  });

  test("404s for visitors who are not Customers", async () => {
    currentVisitor.mockResolvedValue({ state: "guest" });

    expect((await GET(request, context("4", "photo-1"))).status).toBe(404);
  });

  test("404s when file-storage is unreachable", async () => {
    viewUrl.mockRejectedValue(new Error("down"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await GET(request, context("4", "photo-1"))).status).toBe(404);
  });
});
