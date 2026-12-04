import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { OpenRolesPagination, openRolesHref } from "../app/(careers)/careers/_components/open-roles-pagination";

const render = (props: Partial<Parameters<typeof OpenRolesPagination>[0]> = {}) =>
  renderToStaticMarkup(
    <OpenRolesPagination filters={{}} page={1} pageCount={2} firstIndex={0} shown={5} total={6} {...props} />,
  );

describe("Open roles pagination", () => {
  test("links keep the active filters and land on the Open roles list", () => {
    expect(openRolesHref({ department: "Production", location: "Main Kitchen" }, 2)).toBe(
      "/careers?department=Production&location=Main+Kitchen&page=2#open-roles",
    );
    expect(openRolesHref({}, 1)).toBe("/careers#open-roles");
    expect(openRolesHref({ employmentType: "Full-time" }, 1)).toBe("/careers?employmentType=Full-time#open-roles");
  });

  test("the first page offers Next only", () => {
    const markup = render();
    expect(markup).toContain("Showing 1–5 of 6");
    expect(markup).toContain("Page 1 of 2");
    expect(markup).toContain('href="/careers?page=2#open-roles"');
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Previous<\/button>/);
  });

  test("the last page offers Previous only", () => {
    const markup = render({ page: 2, firstIndex: 5, shown: 1 });
    expect(markup).toContain("Showing 6–6 of 6");
    expect(markup).toContain('href="/careers#open-roles"');
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Next<\/button>/);
  });

  test("nothing shows when every role fits on one page", () => {
    expect(render({ pageCount: 1, shown: 5, total: 5 })).toBe("");
  });
});
