import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/products" }));
vi.mock("@/components/features/catalog/search-overlay", () => ({
  SearchOverlay: () => null,
  prefetchSearchResults: async () => {},
}));

import { Header } from "../components/shared/header";

function render() {
  return renderToStaticMarkup(
    <Header
      freeShippingAmount="₱1,000"
      desktopSession={null}
      mobileCart={null}
      mobileSession={<a href="/signin">Sign in</a>}
    />,
  );
}

describe("Shop header on small screens", () => {
  test("the menu button opens a side drawer, which starts closed", () => {
    const markup = render();

    expect(markup).toContain('aria-label="Open menu"');
    expect(markup).toContain('aria-controls="shop-header-menu"');
    expect(markup).toMatch(/class="[^"]*fixed inset-0 z-50[^"]*md:hidden[^"]*hidden/);
    expect(markup).toContain('id="shop-header-menu"');
    expect(markup).toContain('aria-label="Close menu"');
  });

  test("the drawer lists every section and holds the session calls to action", () => {
    const drawer = render().split('id="shop-header-menu"')[1];

    for (const href of ["/", "/products", "/faq", "/careers"]) expect(drawer).toContain(`href="${href}"`);
    expect(drawer).toContain("About Us");
    expect(drawer).toContain('href="/signin"');
  });
});
