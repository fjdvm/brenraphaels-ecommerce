import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailParagraph, renderEmailLayout } from "./layout";

const brandName = "Bren Raphael's Ube Jam & Halaya";

export type WelcomeEmailInput = { firstName: string; shopUrl: string };

export function renderWelcomeEmail({ firstName, shopUrl }: WelcomeEmailInput) {
  return renderBrandedEmail({
    subject: `Welcome to ${brandName}`,
    eyebrow: "Welcome",
    heading: `Welcome, ${firstName}`,
    subtitle: "Handcrafted ube jam & halaya, made with care.",
    body: "Your account is ready. Browse our ube jam and halaya, and order whenever you like.",
    reason: `You're receiving this email because you signed up at ${brandName}.`,
    shopUrl,
  });
}

/** The welcome and welcome-back emails: a hero, one paragraph and Start shopping. */
export function renderBrandedEmail({
  subject,
  eyebrow,
  heading,
  subtitle,
  body,
  reason,
  shopUrl,
}: {
  subject: string;
  eyebrow: string;
  heading: string;
  subtitle: string;
  body: string;
  reason: string;
  shopUrl: string;
}) {
  const html = renderEmailLayout({
    preheader: body,
    eyebrow,
    headline: heading,
    subtitle,
    content: emailParagraph(body),
    button: { label: "Start shopping", href: shopUrl },
    helpText: reason,
  });
  const text = `${brandName}\n\n${heading}\n\n${body}\n\nStart shopping: ${shopUrl}\n\n${reason}`;
  return { subject, html, text };
}

export async function sendWelcomeEmail(recipient: string, firstName: string) {
  const siteUrl = requiredEnvironment("NEXT_PUBLIC_SITE_URL");
  const { transport, sender } = createBrevoTransport();
  const { subject, html, text } = renderWelcomeEmail({ firstName, shopUrl: new URL("/shop", siteUrl).toString() });
  await transport.sendMail({ from: sender, to: recipient, subject, html, text });
}
