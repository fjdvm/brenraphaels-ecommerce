import { describe, expect, test } from "vitest";

import { renderMagicLinkEmail } from "../lib/email/magic-link-template";

const destination = "https://shop.example/verify-email?token=abc&x=1";

describe("The verification and password-reset email", () => {
  test("puts the link on the button and in a paste-in fallback", () => {
    const { html } = renderMagicLinkEmail({
      linkType: "email-verification",
      destination,
    });

    const escaped = "https://shop.example/verify-email?token=abc&amp;x=1";
    expect(html.split(`href="${escaped}"`)).toHaveLength(3);
    expect(html).toContain("Please verify your email");
    expect(html).toContain("Verify my email");
  });

  test("shows the hosted logo with alt text for clients that block images", () => {
    const { html } = renderMagicLinkEmail({
      linkType: "email-verification",
      destination,
    });

    expect(html).toMatch(/src="https:\/\/[^"]+\/images\/email\/logo\.png"/);
    expect(html).toContain('alt="Bren Raphael&#39;s"');
  });

  test("uses the shared template: purple hero and the reason under the divider", () => {
    const { html } = renderMagicLinkEmail({
      linkType: "email-verification",
      destination,
    });

    expect(html).toContain("background:#4A2373");
    expect(html).toContain("You&#39;re receiving this email because you signed up");
  });

  test("uses reset wording and keeps the subject for a password reset", () => {
    const { html, subject, text } = renderMagicLinkEmail({
      linkType: "forget-password",
      destination,
    });

    expect(subject).toBe("Reset your password — Bren Raphael's Ube Jam & Halaya");
    expect(html).toContain("Reset password");
    expect(text).toContain(`Reset password: ${destination}`);
  });

  test("keeps the verification subject and a plain-text version with the raw link", () => {
    const { subject, text } = renderMagicLinkEmail({
      linkType: "email-verification",
      destination,
    });

    expect(subject).toBe("Verify your email — Bren Raphael's Ube Jam & Halaya");
    expect(text).toContain(`Verify my email: ${destination}`);
  });
});
