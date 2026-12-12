import Link from "next/link";

import { ContentPage } from "@/components/shared/content-page";

export const metadata = { title: "Refund Policy" };

const linkClass = "font-semibold text-primary underline";

export default function ReturnsPage() {
  return (
    <ContentPage eyebrow="Customer care" title="Refund Policy">
      <section>
        <h2 className="font-serif text-2xl text-primary">
          1. Perishable Goods
        </h2>
        <p>
          Our Ube Jam and Halaya are made fresh and are perishable, so we
          cannot accept returns for a change of mind.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">2. What We Cover</h2>
        <p>
          We refund products that arrive damaged, defective or spoiled, or
          that are not what you ordered, once we have verified your report.
          Refunds are available for orders paid online (GCash, Maya or bank
          transfer). We do not send replacements: if you would like the item
          again, please place a new order.
        </p>
        <p>
          Damage caused by the courier (Lalamove, Grab or J&amp;T Express)
          after we properly handed your order over is not covered by this
          policy. If that happens, we open a Support ticket and help you raise
          a claim with the courier.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">3. How to Report</h2>
        <p>
          Report the problem from{" "}
          <Link className={linkClass} href="/profile/orders">
            My orders
          </Link>{" "}
          within 24 hours of delivery. Choose the items affected, tell us the
          reason, and add your proof:
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>Up to 3 photos (JPG or PNG, 5 MB each)</li>
          <li>A short video (MP4 or MOV, up to 25 MB)</li>
          <li>The batch code and expiry date clearly visible on the item</li>
        </ul>
        <p className="mt-2">
          Marking your order as received ends the 24-hour window, so please
          check your items before you do.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">4. Our Check</h2>
        <p>
          Our team checks the batch code and expiry date in your photos and
          video against our records and the retention sample we keep for
          every batch, and decides whether it is a product fault or courier
          damage. We let you know the outcome in your notifications and in My orders.
        </p>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          5. Refunds
        </h2>
        <p>
          You do not need to ship anything back. Damaged goods are disposed of
          for food safety.
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>
            Once a manager approves your return, the refund goes back through
            Xendit. A QR Ph payment is paid out to the GCash, Maya or bank
            account you give us; older GCash or Maya payments go back to the
            account you paid with.
          </li>
          <li>
            If no account is saved, we email you a link to add one.
          </li>
        </ul>
      </section>
      <section>
        <h2 className="font-serif text-2xl text-primary">
          6. Cancelling an Order
        </h2>
        <p>
          Before you pay and before we start preparing your order, you can
          ask to cancel it from My orders, and our team confirms. After that,
          open a{" "}
          <Link className={linkClass} href="/support">
            Support ticket
          </Link>{" "}
          and our team will review it. If a paid order is cancelled, your
          payment is refunded through Xendit once a manager approves.
        </p>
      </section>
    </ContentPage>
  );
}
