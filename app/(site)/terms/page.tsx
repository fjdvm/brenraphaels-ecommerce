import Link from "next/link";

import { ContentPage } from "@/components/shared/content-page";
import { COD_ENABLED } from "@/lib/orders/cod";

export const metadata = { title: "Terms of Service" };

const linkClass = "font-semibold text-primary underline";

export default function TermsPage() {
  return (
    <ContentPage eyebrow="Legal" title="Terms of Service">
      <section>
        <h2 className="font-serif text-2xl text-primary">1. Introduction</h2>
        <p>
          By accessing or using our website and purchasing our artisanal
          products, you agree to these Terms of Service.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">2. Your Account</h2>
        <p>
          You need an account to place an order. Keep your details accurate
          and your password private.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          3. Products &amp; Orders
        </h2>
        <p>
          Orders are placed on this website. Products are subject to
          availability, and we may limit quantities per customer or order. An
          order paid online is confirmed once the payment goes through; a Cash
          on Delivery order is confirmed by our team before we prepare it.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          4. Pricing &amp; Payment
        </h2>
        <p>
          Prices may change without notice, but your total, including the
          delivery fee, is fixed when you check out. Senior Citizen and PWD
          discounts are given only for walk-in purchases at our store, not on
          online orders. We accept {COD_ENABLED ? "Cash on Delivery, and " : ""}QR Ph,
          scanned with GCash, Maya or your bank&apos;s app on the secure page of our
          payment provider, Xendit. We never ask you to send a payment screenshot.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">5. Delivery</h2>
        <p>
          We deliver through Lalamove, quoted live for the pin you set at
          checkout. Please make sure your address and pin are accurate and
          that someone can receive the order. If a delivery fails, our team
          contacts you to arrange the next step.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          6. Perishable Product Handling
        </h2>
        <p>
          Our ube jam and halaya are perishable. Please store them as soon as
          they arrive, following the storage guidance in our{" "}
          <Link className={linkClass} href="/faq">
            FAQ
          </Link>
          .
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          7. Cancellations, Returns &amp; Refunds
        </h2>
        <p>
          You can cancel an order from My orders before you pay; after that,
          contact us through a Support ticket and our team will review it. Damaged, defective or spoiled products on an order
          paid online may be refunded if reported within 24 hours of
          delivery; we do not send replacements.
          Refunds are sent through Xendit once approved by our team. The full
          rules are in our{" "}
          <Link className={linkClass} href="/returns">
            Return &amp; Refund Policy
          </Link>
          .
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          8. Order Assistant
        </h2>
        <p>
          Our Order assistant is an automated helper that answers questions
          about your own orders and our shop. It can make mistakes, it cannot
          change, cancel or refund anything, and it makes no promises about
          refunds, discounts or replacements. Those are decided by our team.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">9. Governing Law</h2>
        <p>
          These terms are governed by the laws of the Republic of the
          Philippines.
        </p>
      </section>
    </ContentPage>
  );
}
