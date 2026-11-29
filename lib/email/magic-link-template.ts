import { emailParagraph, escapeHtml, renderEmailLayout, EMAIL_TOKENS as t } from "./layout";

export type MagicLinkType = "email-verification" | "forget-password";

type MagicLinkTemplateInput = {
  linkType: MagicLinkType;
  /** Where the button and the pasted-link fallback go. */
  destination: string;
};

const brandName = "Bren Raphael's Ube Jam & Halaya";

const copy = {
  "email-verification": {
    action: "Verify your email",
    eyebrow: "Verify your email",
    heading: "Please verify your email",
    subtitle: "One quick step to finish creating your account.",
    body: "Welcome to Bren Raphael's. Confirm your email address to finish creating your account.",
    button: "Verify my email",
    reason: `You're receiving this email because you signed up at ${brandName}. If this wasn't you, you can safely ignore it.`,
  },
  "forget-password": {
    action: "Reset your password",
    eyebrow: "Account security",
    heading: "Reset your password",
    subtitle: "Choose a new password for your account.",
    body: "We received a request to reset the password for your account. Use the button below to choose a new one.",
    button: "Reset password",
    reason:
      "If you didn't ask to reset your password, you can safely ignore this email. Your password will not change.",
  },
} satisfies Record<MagicLinkType, Record<string, string>>;

export function renderMagicLinkEmail({ linkType, destination }: MagicLinkTemplateInput) {
  const text = copy[linkType];
  const subject = `${text.action} — ${brandName}`;

  const html = renderEmailLayout({
    preheader: text.body,
    eyebrow: text.eyebrow,
    headline: text.heading,
    subtitle: text.subtitle,
    greeting: "Hi there,",
    content: emailParagraph(text.body),
    button: { label: text.button, href: destination },
    afterButtons: `<p style="margin:20px 0 0;font-family:${t.sans};font-size:12px;line-height:20px;color:${t.muted};">Or paste this link into your browser:<br><a href="${escapeHtml(destination)}" style="color:${t.primary};word-break:break-all;">${escapeHtml(destination)}</a></p>`,
    helpText: text.reason,
  });

  const plain = `${brandName}\n\n${text.heading}\n\n${text.body}\n\n${text.button}: ${destination}\n\n${text.reason}`;

  return { subject, html, text: plain };
}
