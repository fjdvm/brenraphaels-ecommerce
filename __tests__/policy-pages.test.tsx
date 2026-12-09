import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PrivacyPage from "@/app/(site)/privacy/page";
import ReturnsPage from "@/app/(site)/returns/page";
import TermsPage from "@/app/(site)/terms/page";
import { faqGroups } from "@/lib/faq/faqs";
import { COD_ENABLED } from "@/lib/orders/cod";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("customer policy pages follow the current workflow", () => {
  it("hides store pickup from the FAQ and drops the retired payment proof", () => {
    const all = JSON.stringify(faqGroups);
    expect(faqGroups.map((group) => group.heading)).not.toContain("Pickup");
    expect(all).not.toMatch(/pickup/i);
    expect(all).toContain("Xendit");
    expect(all).toContain("Lalamove");
  });

  it("the FAQ answers follow the current rules", () => {
    const answer = (question: string) => JSON.stringify(faqGroups.flatMap((group) => group.faqs).find((faq) => faq.question === question)?.answer ?? null);
    // Cancelling depends on the Order's phase: at once in To pay, a request a manager decides in To ship, a ticket once packing starts.
    expect(answer("Can I cancel my order?")).toMatch(/cancelled at once/);
    expect(answer("Can I cancel my order?")).toMatch(/cancel request/);
    expect(answer("Can I cancel my order?")).toMatch(/packing has started/i);
    expect(answer("Shipping & Delivery")).toMatch(/Metro Manila \(NCR\) and Rizal/);
    expect(answer("Shipping & Delivery")).not.toMatch(/how close you are/);
    expect(answer("What if my delivery fails?")).toMatch(/Request refund/);
    expect(answer("What if my delivery fails?")).toMatch(/receiver's side/);
    expect(answer("Shipping & Delivery")).toMatch(/cannot come back to our warehouse/);
    if (COD_ENABLED) expect(answer("Payment Methods")).toMatch(/rider pays for your order up front/);
    expect(answer("What if my order arrives damaged or spoiled?")).toMatch(/lot code/);
    // The Cart limit is a CREOMS setting, so the FAQ never states a number.
    expect(answer("How many of one item can I order?")).toMatch(/set by our team/);
    expect(answer("How many of one item can I order?")).not.toMatch(/\d/);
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
