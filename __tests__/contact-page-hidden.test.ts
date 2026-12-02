import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test, vi } from "vitest";

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/email/contact-message-email", () => ({ sendContactMessageEmail: sendEmail }));
vi.mock("@/lib/audit/record", () => ({ ANONYMOUS: {}, recordAudit: vi.fn() }));

import ContactPage from "../app/(site)/contact/page";
import { sendContactMessage } from "../app/(site)/contact/actions";
import { contactPageOpen } from "../lib/site/contact-page";

/** Every source file under these folders, except the hidden page's own. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return path.includes(join("(site)", "contact")) ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("the Contact page is hidden (owner's decision, 2026-12-02)", () => {
  test("/contact answers 404", () => {
    expect(contactPageOpen).toBe(false);
    expect(() => ContactPage()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  });

  test("its form sends nothing", async () => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ name: "Ana", email: "ana@example.com", topic: "General inquiry", comment: "Hello" })) form.set(name, value);
    expect(await sendContactMessage({}, form)).toEqual({ message: "The contact form is not available." });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test("the header nav shows no Contact link", () => {
    const header = readFileSync("components/shared/header.tsx", "utf8");
    expect(header).not.toMatch(/label: "Contact"/);
    expect(header).not.toMatch(/["'`]\/contact["'`]/);
  });

  test("no page, menu, footer, email or the sitemap links to it", () => {
    // A link is "/contact" in quotes or `${site}/contact`; route-access only lists it as a public path, so all get the 404.
    const link = /["'`]\/contact["'`]|\}\/contact[`"']/;
    const linking = ["app", "components", "lib"].flatMap(sources).filter((path) => link.test(readFileSync(path, "utf8")));
    expect(linking).toEqual([join("lib", "auth", "route-access.ts")]);
    expect(readFileSync("app/sitemap.ts", "utf8")).not.toMatch(/contact/);
  });
});
