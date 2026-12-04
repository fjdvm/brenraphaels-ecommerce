import { describe, expect, test } from "vitest";

import { openRolesPageSize, paginate } from "../lib/careers/paginate";

const roles = Array.from({ length: 6 }, (_, index) => `role-${index + 1}`);

describe("paginate", () => {
  test("Open roles show five per page", () => {
    expect(openRolesPageSize).toBe(5);
  });

  test("slices the requested page", () => {
    expect(paginate(roles, 1, 5)).toEqual({ page: 1, pageCount: 2, firstIndex: 0, items: roles.slice(0, 5) });
    expect(paginate(roles, 2, 5)).toEqual({ page: 2, pageCount: 2, firstIndex: 5, items: ["role-6"] });
  });

  test("holds a page out of range on the nearest real page", () => {
    expect(paginate(roles, 9, 5).page).toBe(2);
    expect(paginate(roles, 0, 5).page).toBe(1);
    expect(paginate(roles, Number.NaN, 5).page).toBe(1);
  });

  test("an empty or short list is a single page", () => {
    expect(paginate([], 3, 5)).toEqual({ page: 1, pageCount: 1, firstIndex: 0, items: [] });
    expect(paginate(roles.slice(0, 5), 1, 5).pageCount).toBe(1);
  });
});
