// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const listProducts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/catalog/catalog", () => ({ createCatalogStore: () => ({ listProducts }) }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));

import { Bestsellers } from "@/components/features/home/bestsellers";

beforeEach(() => listProducts.mockReset());

describe("Bestsellers", () => {
  test("leaves the whole section out when the catalog has no products", async () => {
    listProducts.mockResolvedValue([]);
    const { container } = render(await Bestsellers());
    expect(container.innerHTML).toBe("");
    expect(screen.queryByText("Bestsellers")).toBeNull();
  });

  test("shows the heading with the products", async () => {
    listProducts.mockResolvedValue([
      { slug: "ube-halaya", name: "Ube Halaya Smooth", image: "/x.jpg", lowestPriceInCentavos: 21900, highestPriceInCentavos: 21900 },
    ]);
    render(await Bestsellers());
    expect(screen.getByRole("heading", { name: "Bestsellers" })).toBeTruthy();
    expect(screen.getByText("Ube Halaya Smooth")).toBeTruthy();
  });
});
