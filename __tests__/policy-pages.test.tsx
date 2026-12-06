import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "@/app/(site)/privacy/page";
import ReturnsPage from "@/app/(site)/returns/page";
import TermsPage from "@/app/(site)/terms/page";
import { faqGroups } from "@/lib/faq/faqs";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("customer policy pages follow the current workflow", () => {
  it("hides store pickup from the FAQ and drops the retired payment proof", () => {
    const all = JSON.stringify(faqGroups);
    expect(faqGroups.map((group) => group.heading)).not.toContain("Pickup");
    expect(all).not.toMatch(/pickup/i);
    expect(all).toContain("Xendit");
    expect(all).toContain("Lalamove");
  });

  it("states the 24-hour window, batch-code evidence and Xendit refunds on the Return policy", () => {
    const page = text(renderToStaticMarkup(<ReturnsPage />));
    expect(page).toContain("within 24 hours of delivery");
    expect(page).toContain("batch code and expiry date");
    expect(page).toContain("the refund goes back through Xendit");
    expect(page).toContain("orders paid online");
    expect(page).toContain("We do not send replacements");
    expect(page).not.toMatch(/Cash on Delivery/);
    expect(page).not.toMatch(/two hours/i);
  });

  it("names Xendit payments in the Terms and Azure hosting, not Vercel, in the Privacy Policy", () => {
    const terms = text(renderToStaticMarkup(<TermsPage />));
    expect(terms).toContain("Xendit");
    expect(terms).toContain("only for walk-in purchases at our store, not on");
    const privacy = text(renderToStaticMarkup(<PrivacyPage />));
    expect(privacy).toContain("Microsoft Azure");
    expect(privacy).not.toContain("Vercel");
    expect(privacy).not.toContain("PWD ID");
  });
});
