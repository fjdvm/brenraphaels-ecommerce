import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { renderBrandedEmail, type WelcomeEmailInput } from "./welcome-email";

const brandName = "Bren Raphael's Ube Jam & Halaya";

export function renderWelcomeBackEmail({ firstName, shopUrl }: WelcomeEmailInput) {
  return renderBrandedEmail({
    subject: `Welcome back to ${brandName}`,
    eyebrow: "Welcome back",
    heading: `Welcome back, ${firstName}`,
    subtitle: "Your orders and details are just as you left them.",
    body: "Your account is back, with your orders and details just as you left them. Pick up where you stopped whenever you like.",
    reason: `You're receiving this email because you signed up again at ${brandName}.`,
    shopUrl,
  });
}

export async function sendWelcomeBackEmail(recipient: string, firstName: string) {
  const siteUrl = requiredEnvironment("NEXT_PUBLIC_SITE_URL");
  const { transport, sender } = createBrevoTransport();
  const { subject, html, text } = renderWelcomeBackEmail({ firstName, shopUrl: new URL("/shop", siteUrl).toString() });
  await transport.sendMail({ from: sender, to: recipient, subject, html, text });
}
