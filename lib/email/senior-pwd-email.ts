import { createBrevoTransport, requiredEnvironment } from "./brevo-transport";
import { emailPanel, emailParagraph, escapeHtml, renderEmailLayout } from "./layout";

/** Tells the Customer the result of their ID check, once. Never carries the ID number. */
export async function sendSeniorPwdDecisionEmail(
  recipient: string,
  decision: { status: "approved" | "declined" | "revoked"; expiresOn: string | null; reason: string | null },
) {
  const { transport, sender } = createBrevoTransport();
  const shop = requiredEnvironment("NEXT_PUBLIC_SITE_URL");
  const content = decision.status === "approved"
    ? { headline: "Your ID is verified", lines: ["Your Senior Citizen / PWD ID is verified.",
      `You get 5% off one item per order until your ID expires on ${decision.expiresOn}. We deleted the photo and keep only that you're verified.`] }
    : decision.status === "declined"
      ? { headline: "We couldn't approve your ID", lines: ["We couldn't approve your Senior Citizen / PWD ID.",
        "Your order continues at full price. You can send your ID again at checkout on a new order."] }
      : { headline: "Your verification was withdrawn", lines: ["Your Senior Citizen / PWD verification was withdrawn.",
        "The 5% discount no longer applies to new orders."] };
  const reason = decision.status === "approved" ? null : decision.reason;
  const text = [content.lines[0], ...(reason ? ["", `Reason: ${reason}`] : []), "", content.lines[1]];
  await transport.sendMail({
    from: sender, to: recipient,
    subject: `Your Senior Citizen / PWD ID: ${decision.status}`,
    html: renderEmailLayout({
      preheader: content.lines[0],
      eyebrow: "Senior Citizen / PWD ID",
      headline: content.headline,
      subtitle: decision.status === "approved" ? "5% off one item per order." : undefined,
      content: [
        emailParagraph(content.lines[0]),
        reason ? emailPanel("Reason", [escapeHtml(reason)]) : "",
        emailParagraph(content.lines[1]),
      ].join("\n"),
      button: { label: "Visit the shop", href: shop },
    }),
    text: [...text, "", shop].join("\n"),
  });
}
