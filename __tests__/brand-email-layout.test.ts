import { afterEach, describe, expect, test, vi } from "vitest";

import { emailTextBody, renderEmailLayout } from "../lib/email/layout";

const base = { preheader: "Preview", eyebrow: "Order #12", headline: "Your order is on the way", content: "<p>Body</p>" };

afterEach(() => vi.unstubAllEnvs());

describe("the shared email template", () => {
  test("has the header logo, the purple hero and the dark footer", () => {
    vi.stubEnv("EMAIL_ASSETS_URL", "https://shop.test/");
    const html = renderEmailLayout({ ...base, subtitle: "Track it below", greeting: "Hi Ana," });
    expect(html.match(/src="https:\/\/shop\.test\/images\/email\/logo\.png"/g)).toHaveLength(2);
    expect(html).toContain("background:#4A2373");
    expect(html).toContain("background:#2B1B45");
    expect(html).toMatch(/<h1[^>]*>Your order is on the way<\/h1>/);
    expect(html).toContain("Track it below");
    expect(html).toContain(">Hi Ana,</p>");
    expect(html).toContain("handmade in Antipolo, Rizal");
    expect(html).toContain("All rights reserved.");
  });

  test("links the social icons and the transactional footer, never Unsubscribe", () => {
    vi.stubEnv("EMAIL_ASSETS_URL", "https://shop.test");
    const html = renderEmailLayout(base);
    for (const icon of ["facebook", "instagram", "tiktok"]) expect(html).toContain(`https://shop.test/images/email/${icon}.png`);
    expect(html).toContain('href="https://shop.test/faq"');
    expect(html).toContain('href="https://shop.test/support"');
    expect(html).not.toContain("Unsubscribe");
  });

  test("adds Unsubscribe and Update preferences only when given", () => {
    const html = renderEmailLayout({ ...base, footer: { unsubscribeUrl: "https://shop.test/u", preferencesUrl: "https://shop.test/p" } });
    expect(html).toMatch(/href="https:\/\/shop\.test\/u"[^>]*>Unsubscribe</);
    expect(html).toMatch(/href="https:\/\/shop\.test\/p"[^>]*>Update preferences</);
  });

  test("shows the buttons as pills and the default help text", () => {
    const html = renderEmailLayout({ ...base, button: { label: "View Order", href: "https://shop.test/o?a=1&b=2" }, secondaryButton: { label: "Back", href: "https://shop.test" } });
    expect(html).toMatch(/href="https:\/\/shop\.test\/o\?a=1&amp;b=2"[^>]*border-radius:50px[^>]*>View Order</);
    expect(html.indexOf(">Back<")).toBeLessThan(html.indexOf(">View Order<"));
    expect(html).toContain("Just reply to this email or reach us through the Help Center");
  });

  test("loads images from the live shop by default, never the site URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://brenraphaels.vercel.app");
    const html = renderEmailLayout(base);
    expect(html).toContain('src="https://shop.buildwrite.me/images/email/logo.png"');
    expect(html).not.toContain("vercel.app");
  });

  test("escapes the hero and the help text", () => {
    const html = renderEmailLayout({ ...base, eyebrow: "<i>", headline: "<b>x</b>", subtitle: "<s>", helpText: "<u>" });
    expect(html).not.toMatch(/<i>|<b>x|<s>|<u>/);
  });

  test("turns plain text into paragraphs and lists", () => {
    const html = emailTextBody("One\ntwo\n\n- a\n- <b>\n\nEnd");
    expect(html).toContain("One<br>two");
    expect(html).toContain("<li style=\"margin:0 0 4px;\">&lt;b&gt;</li>");
    expect(html.match(/<p /g)).toHaveLength(2);
  });
});
