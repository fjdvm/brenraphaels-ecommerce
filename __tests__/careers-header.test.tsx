import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/careers" }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.value }));
vi.mock("@/app/(careers)/careers/actions", () => ({ signOutApplicantAction: async () => {} }));
vi.mock("@/lib/careers/auth", () => ({ careersSession: vi.fn() }));
vi.mock("@/lib/careers/inbox", () => ({ unreadApplicantInboxCount: async () => 0 }));

import { CareersHeader, CareersHeaderFallback } from "../components/features/careers/careers-header";
import { careersHeaderIsTransparent } from "../components/features/careers/careers-header-frame";
import { careersSession } from "@/lib/careers/auth";

const sectionLinks = ["/careers#open-roles", "/careers#life", "/careers#how-hiring-works"];

async function render(applicant: { fullName: string; email: string } | null) {
  vi.mocked(careersSession).mockResolvedValue(applicant as never);
  return renderToStaticMarkup(await CareersHeader());
}

describe("Careers header", () => {
  test("a guest sees the section links, Sign in and Become an applicant", async () => {
    const markup = await render(null);
    for (const href of sectionLinks) expect(markup).toContain(`href="${href}"`);
    expect(markup).toContain('href="/careers/signin"');
    expect(markup).toContain("Become an applicant");
    expect(markup).not.toContain("My applications");
  });

  test("an Applicant sees the same section links, My applications, the bell and the profile menu", async () => {
    const markup = await render({ fullName: "Mylene Santos", email: "m@example.com" });
    for (const href of sectionLinks) expect(markup).toContain(`href="${href}"`);
    expect(markup).toContain("My applications");
    expect(markup).toContain('href="/careers/notifications"');
    expect(markup).toContain("MS");
    expect(markup).toContain("Mylene");
    expect(markup).toContain('href="/careers/profile"');
    expect(markup).not.toContain('href="/careers/signin"');
  });

  test("the header and its fallback are sticky and float transparent over the Careers hero before scrolling", async () => {
    pathname.value = "/careers";
    for (const markup of [await render(null), renderToStaticMarkup(<CareersHeaderFallback />)]) {
      expect(markup).toMatch(/<header[^>]*class="[^"]*sticky top-0/);
      expect(markup).toContain('data-transparent=""');
      expect(markup).toContain('data-theme="dark"');
      expect(markup).toContain("-mb-[97px]");
    }
  });

  test("other Careers pages get a solid sticky header", async () => {
    pathname.value = "/careers/applications";
    const markup = await render(null);
    expect(markup).toMatch(/<header[^>]*class="[^"]*sticky top-0/);
    expect(markup).not.toContain("data-transparent");
    expect(markup).toContain("bg-surface");
    pathname.value = "/careers";
  });

  test("only the Careers landing page, before scrolling, is transparent", () => {
    expect(careersHeaderIsTransparent("/careers", false)).toBe(true);
    expect(careersHeaderIsTransparent("/careers", true)).toBe(false);
    expect(careersHeaderIsTransparent("/careers/applications", false)).toBe(false);
  });
});
