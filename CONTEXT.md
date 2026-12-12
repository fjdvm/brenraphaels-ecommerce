# Bren Raphael's Storefront

The online shop where people buy Bren Raphael's Ube Jam & Halaya. This context covers how people become Customers, prove they own their email, keep their personal details, browse products, place and pay for Orders, and give Feedback. This context is Customer-facing only: it has no staff or admin UI, and it shares no data, accounts, or vocabulary with the [Careers](./app/(careers)/CONTEXT.md) context living alongside it in this same app — see [Context Map](./CONTEXT-MAP.md). A Customer and an Applicant are unrelated identities, even for the same person.

CREOMS (Customer Relationship & E-commerce Ordering Management System) is a separate application, built later. It manages Orders from the staff side (quoting delivery fees, verifying payment, advancing status) and, once built, answers Support Tickets from the staff side. For Orders, CREOMS reads them through a read-only database role and changes them only through this app's Order status endpoint, so the transition rules and Customer emails stay here — this app owns and remains the source of truth for Order data (see [ADR-0003](./docs/adr/0003-ecommerce-and-creoms-integrate-over-api-not-shared-database.md)). Support Tickets are the exception: this app and CREOMS share one Neon database for Ticket data, with this app as the sole owner of that schema and its migrations (see [ADR-0007](./docs/adr/0007-support-tickets-integrate-via-shared-database.md)). Either way, CREOMS's own staff sign in through a separate service (br-auth-service), not Neon Auth, so staff identity never lives in this app's database.

## Language

**Customer**:
A person who shops at the store, identified by their email address. A Customer has a Contact number, a Marketing opt-in answer, and one or more Addresses. Staff and admins are not Customers.
_Avoid_: User, account, profile, shopper

**Sign-up**:
A person becoming a Customer. Since 2026-12-13 the shop is entered only through **Sign in with Google**: a first Google sign-in makes the login, and the person then gives their personal information on the complete-profile form. There is no email-and-password sign-in, sign-up or password reset on the shop (Careers keeps its own).
_Avoid_: Registration, enrollment

**Verified**:
A Customer whose email address is proven to be theirs by confirming a message sent to it. A Customer who is not Verified cannot sign in.
_Avoid_: Confirmed, activated

**Contact number**:
A Philippine mobile number the shop can use to reach the Customer about an order. It is collected at sign-up, or on the complete-profile form for a login whose details were never saved, but is not itself verified.
_Avoid_: Phone, mobile, cellphone

**Marketing opt-in**:
The Customer's explicit yes-or-no answer to receiving promotional emails, asked at sign-up with no pre-selected answer.
_Avoid_: Newsletter subscription, consent flag

**Unsubscribe link**:
A public link in the footer of every Marketing Email, unique to one Customer and not guessable. Opening it, without signing in, sets that Customer's Marketing opt-in to no at once and shows a confirmation page. Opening it again changes nothing. A link that is invalid or has been altered changes nothing and says so.
_Avoid_: Opt-out link

**Address**:
A place the shop can deliver to, with a label (Home, Work, Other). A Customer gives their first Address at sign-up and may add, edit, or remove Addresses afterwards.
_Avoid_: Location, shipping info

**Default address**:
The one Address of a Customer that is pre-selected when they need to choose where to deliver.
_Avoid_: Primary address, main address

**Visitor**:
Anyone using the site, classified as signed out, signed in but still needing to finish their details, or a complete Customer.
_Avoid_: User, guest

**Order**:
A Customer's request to buy one or more Sizes, placed against one fulfillment method (Pickup or Delivery) and one payment method (Cash on Delivery or GCash). Only a Customer can place an Order. A Delivery Order keeps its own copy of the chosen Address as it was at checkout, so editing or deleting that Address later never changes the Order.
_Avoid_: Purchase, transaction

**Order status**:
Where an Order is in its lifecycle: `placed`, `confirmed` (Delivery fee quoted, Pickup Orders skip straight here; an online Order paid through Xendit is placed straight into `confirmed` with its final amounts and waits only for payment, see ADR-0011), `awaiting payment` and `paid` (GCash Orders only; Cash on Delivery Orders skip both), `preparing`, `dispatched`, `delivered`, `received` (the Customer confirms they have it, ending their right to request a Return), or `cancelled`. A Customer's own Cancel follows the Order phase (owner's decisions, 2026-12-06 and 2026-12-07): in **To pay** it cancels the Order at once, with a reason (nothing was paid), releases its stock, closes the Order's open Xendit invoice (if Xendit is down the cancel still stands, and a payment that lands later goes to Manager review) and emails them, saying they can order again; in **To ship**, until packing starts (`paid`, or Cash on Delivery `confirmed`), it is a Cancellation request a CREOMS Manager decides, and approving a paid Order refunds it through Xendit; once packing has started (`preparing`, or Staff began packing) the Customer sees "Packing has started. Contact us", which opens a Ticket about the Order; from **To receive** on the Customer cannot cancel (`POST /api/orders/[id]/cancellation` answers 409) and a problem after delivery is a Return. `lib/orders/customer-cancellable.ts` (`customerCancelMode`) holds the rule. An online Order moves to To ship when Xendit reports it paid. If the webhook is late or the Customer's connection dropped on the way back, the **late-payment check** (`reconcilePendingPayments` in `lib/orders/settle-invoice.ts`) asks Xendit about the Order's waiting invoices. It runs when the Customer returns to the placed page, opens My orders with an Order in To pay, or presses Pay now, and in the expiry job before an unpaid Order is cancelled. It never runs on a timer, and it settles a payment exactly as the webhook would. Staff reject a `placed` Order with a reason, which cancels it; the Customer is emailed "We couldn't accept your Order" with the reason ("Your Order was cancelled" when Staff cancel a confirmed one, saying a refund will follow if it was paid). The confirmation email ("Pay your Order") lists every active Payment account with its number and QR (the QR attached inside the email, since signed links expire), asks for the Order number in the transfer note, and has Cancel order and Pay order buttons that open the Customer's Orders page (`/profile/orders?order=ID&action=cancel|pay`). Staff can cancel an Order up to `preparing`; a `dispatched` Order cannot be cancelled yet.
_Avoid_: Order state, fulfillment status

**Order phase**:
How the Customer and CREOMS name where an Order is, worked out from its Order status, payment method and any open failed delivery, never stored (owner's decision, 2026-12-06): **To pay** (a GCash, Maya or bank Order until paid; a Cash on Delivery Order while `placed`, until Staff confirm it), **To ship** (`paid`, `preparing`, or Cash on Delivery `confirmed`), **To receive** (`dispatched` or `ready for pickup`), **Completed** (`delivered`, `collected`, `received`), **Failed** (`dispatched` with a failed delivery not yet rebooked) and **Cancelled**. My orders opens on **Ongoing** (To pay, To ship, To receive and Failed together) and adds **To rate** (Completed without the Customer's feedback stars), **Returns** and **All**; the Delivery page shows To receive, Failed, Completed, Cancelled and All. The steppers read To pay → To ship → To receive (Ready for pickup) → Completed; the last step reads Delivered instead while the Order is Delivered (the Return window is open and the Customer has not marked it received). **When an Order is Completed (owner's decision, 2026-12-09):** a `delivered` or `collected` Order reads Completed once the Customer marks it received, once its Return window closes, or as soon as a Return on it reaches its end (Declined by a Manager or the Lot check, Refunded, or an old Replaced); a reopened Lot-check rejection makes it Delivered again. A Return still open (Requested, Approved, Goods received) keeps it Delivered past the window until it is decided; a Return the Customer cancelled changes nothing. A Completed Order's card offers only **Contact us** (a new Ticket about the Order), beside its feedback form and any decline reason: no I received my order, Request a refund or Message us, and no new Return.
_Avoid_: Processing

**Cancellation request**:
A Customer's ask to cancel their own Order, with a reason, while it is in **To ship** and packing has not started (owner's decisions, 2026-12-06 and 2026-12-07). Packing and a request racing each other lock the same Order row, so exactly one wins: a request that arrives after packing started is refused with "Contact us", and packing that arrives after a request is refused while the request waits. It never cancels the Order by itself: only a CREOMS Manager-level Role approves or declines it, from the Order page or Approvals, and the Managers holding Orders are emailed when it arrives; a decline needs a reason the Customer sees. While it waits the Order is frozen: nobody can pack, ship or cancel it another way; the Customer may withdraw the request, and after a decline may ask again. Approving cancels the Order, releases its stock, refunds a paid Order through Xendit under the Manager's name (`/api/internal/orders/[id]/cancel-request`), and emails the Customer; the Customer is emailed when the request is received, and declining emails the reason. A request left waiting from before this rule on an unpaid Order closes when the Customer cancels it or the payment window expires. This is separate from the cancellation after dispatch, which is a Manager decision with stock and refund steps.
_Avoid_: Cancel order (the Customer's button only sends a request)

**Failed delivery**:
A courier could not hand a dispatched Delivery Order over, reported by Lalamove ("Recipient unreachable") or recorded by Staff in CREOMS with a reason. There is no redelivery (owner's decision, 2026-12-07): recording it opens the Order's cancellation after dispatch, waiting for a Manager in Approvals, and emails the Customer that the Order will be cancelled and refunded and that they can order again. A Customer-caused reason (Recipient unreachable, Customer not home, Wrong or incomplete address, Refused the item) refunds the items and keeps the Delivery fee; Damaged in transit refunds in full. A booking that ends with no rider is not a failed delivery: the goods never left, so the Order goes back to To ship (Lalamove) or Staff replace the courier booking (manual). A replayed report opens no second cancellation. The redelivery fee of 2026-12-06 is retired: its rows stay as history, and a payment that still arrives for an old link is flagged for a Manager to review and refund.
_Avoid_: Redelivery, Ask to redeliver

**Return**:
A Customer's request concerning one or more whole Order line items, identified by an RMA number, with a reason (damaged, defective, spoiled, wrong item or other), note, evidence photos, a video, and the batch code and expiry date read off the label (shop policy, 2026-11-30: the shop's QA checks them; damage a courier caused after a proper handover is not covered, but the shop helps raise it with the courier). Returns are refund-only (owner's decision, 2026-12-06): a Customer asks for one only after delivery, only on an Order paid online (GCash, Maya or bank through Xendit), with a reason and proof; a Manager approves; the refund goes through Xendit; there is no replacement, so a Customer who wants the item again places a new Order. Cash on Delivery Returns are hidden, not retired: `COD_RETURNS_ENABLED` in `lib/returns/return-rules.ts` is off. Its statuses are Requested, Approved, Goods received, Refunded, Declined and Cancelled by the Customer while Requested; Replaced remains only on Returns decided before 2026-12-06. Staff decide whether goods must come back. A Return never changes the Order's status; Refunded, Replaced and Declined are final. A Declined Return is final for the whole Order (owner's decision, 2026-12-04): the Customer cannot request another Return on it, and the Order card shows the decline and its reason instead of the Return button; only a Return the Customer cancelled can be asked again. The Customer can open their own evidence photos and video from the Return card, and the Delivery photo full size.
_Avoid_: RMA (alone)

**Resolution**:
Refund for a Return (refund-only since 2026-12-06). A Return asks for a refund and is approved as one; a request or decision for a replacement is refused. A refund reduces Total spent. Older Returns may still show a replacement preference or a Replaced outcome as history.
_Avoid_: Outcome, store credit

**Refund**:
Money going back to a Customer, recorded once in `order_refunds` whatever caused it: a cancellation, a cancellation after dispatch, or a Return. A person approves it in CREOMS first; then Xendit sends it. A payment made with GCash or Maya is refunded against its Xendit invoice. Anything else (a bank payment, or Cash on Delivery) is paid out to the GCash, Maya or bank account the Customer gives; if they have none saved, they are emailed a link to give one. Its statuses are Waiting for account, Pending, Succeeded, Failed and Sent by hand. Xendit's webhook settles it, and the Customer is emailed when it starts and when it is sent. A failed refund can be sent again, or sent by hand with proof, and the Customer is emailed that it is delayed. A refused GCash or Maya refund can instead be paid to an account: a Manager switches it, it waits for the Customer's account, and they are emailed the link (epic-crms#914). A refund waiting for an account never expires: the account email goes again at 3 and at 7 days, and at 14 days an unclaimed high-priority Ticket opens for the team, all on the existing Customer-notifications job. Only the masked account number is kept on the refund. A cancellation after dispatch that follows a failed delivery the Customer caused (Recipient unreachable, Customer not home, Wrong or incomplete address, Refused the item) refunds what was paid minus the Delivery fee, because the rider's trip was paid for; any other reason, or no failed delivery, refunds in full (owner's decision, 2026-12-06). The refund keeps the fee and the reason, so the Customer's refund emails say why the fee was not refunded, and the refund's Audit Event names them.
_Avoid_: Reimbursement, store credit

**Refund window**:
The 24 hours after an Order is delivered during which the Customer may request a Return for damaged, defective or wrong items. Marking the Order received closes it early. The window binds only the request; an in-time Return remains valid however long Staff take, and Staff cannot override the window.
_Avoid_: Grace period, return deadline

**Fulfillment method**:
How a Customer's Order reaches them: Pickup (from the store, no fee) or Delivery (to one of the Customer's Addresses).
_Avoid_: Shipping method

**Delivery fee**:
The courier cost of a Delivery Order. When Lalamove is set up it is the live quote for the Customer's pin (ADR-0010): an online Order saves it as its fee at placement (ADR-0011), and Staff confirm a Cash on Delivery Order with it. Otherwise Staff quote it by hand after the Order is `placed` (ADR-0004) and it is written onto the Order when it moves to `confirmed`. A Pickup Order has no Delivery fee. When Lalamove ends a booking with no rider (Expired, Rejected, or Cancelled before pickup) the goods never left, so the Order goes back to `preparing` by itself and the courier and rider are cleared; CREOMS alerts everyone holding Fulfilment, in the app and by email, to book again or use a manual courier. A booking cancelled after pickup is left for a failed delivery (owner's decision, 2026-12-06). When no rider was found at all (Expired), the Customer is emailed that the delivery is delayed. When a Manager approves cancelling a dispatched Order whose Lalamove booking has not been picked up, the storefront cancels the booking first (the shop pays any fee); if the rider already has the goods or Lalamove refuses, they come back as a cancellation after dispatch and the approval shows why (epic-crms#914).
_Avoid_: Shipping fee, quote

**Payment method**:
How a Customer will pay for an Order: Cash on Delivery, settled in cash when the Order arrives and confirmed by the shop first; or GCash, Maya or bank transfer, paid online through Xendit at checkout with no Staff confirmation (pay first, ADR-0011). Without Xendit only Cash on Delivery is offered: there is no manual way to pay. Cash on Delivery was hidden on 2026-12-06 and is offered again (owner's decision, 2026-12-08): `COD_ENABLED` in `lib/orders/cod.ts` is on, so checkout lists Cash on Delivery (items of ₱1,000 or less) beside GCash, Maya and bank. Switching it off hides it again and refuses new COD Orders. Cash on Delivery Returns stay switched off (`COD_RETURNS_ENABLED` in `lib/returns/return-rules.ts`).
_Avoid_: Payment type

**Payment proof**:
Retired (owner's decision, 2026-11-30, epic-crms#826). A GCash reference number, and optionally a screenshot, a Customer used to submit as evidence of a manual transfer. Customers can no longer send one, and CREOMS no longer checks them; online Orders are paid only through Xendit. The `payment_proof_*` columns and `order_payment_proofs` stay as history.
_Avoid_: Payment confirmation, receipt

**Catalog**:
The collection of Products that any Visitor can browse. It does not include a Cart or Orders.
_Avoid_: Inventory, storefront

**Product**:
A flavor or kind the shop sells (e.g. "Ube Halaya Smooth"), with a name, description, and images, offered in one or more Sizes. A weight-only difference is a Size of the same Product; a difference in kind (e.g. 80 vs. 120 mesh Ube Powder) is a separate Product.
_Avoid_: Item, SKU

**Size**:
A specific purchasable weight of a Product (e.g. 250g, 500g), each with its own price and its own available/sold-out flag. The shop shows how many of each Size are left ("12 left", or "Only 4 left" below 10) from CREOMS's stock count, on the product cards, the product page and the quick-order dialog. Each Size is one IMS product: the IMS owns it, its label (Variant), its stock and whether it is still sold; CREOMS owns its shop name, price, image and description (`crms.product_content`; the product page shows the description of its lowest-numbered Size that has one, and an empty one keeps what the shop has), which never go back to the IMS. A new Size goes on sale once CREOMS has given it a price and an image; one already on sale keeps its own until CREOMS sets them. A CREOMS price is a Manager's decision there, so it goes live at once, with no IMS price approval.
_Avoid_: Variant, option, SKU

**Cart**:
The Sizes and quantities a Visitor or Customer intends to buy, held before an Order is placed. A signed-out Visitor's Cart is kept client-side and merges into the Customer's Cart on sign-in. Checkout, and so placing an Order, requires being a Verified, complete Customer.
_Avoid_: Basket, bag

**Visitor feedback report**:
A Visitor's report of a problem or suggestion about the storefront. A report creates an issue for the shop team and does not require an Order.
_Avoid_: Order feedback, review

**Order feedback**:
A Customer's optional rating and free text about their experience with a `delivered` Order, given once, not editable afterward. Visible to the Customer on their own Order and to CREOMS, never shown publicly.
_Avoid_: Review, comment, rating (alone)

**Feedback request**:
The one email and in-app Notification sent to a Customer 2 days after an Order was Delivered, linking to that Order's Feedback form. Sent at most once per Order, with no reminder, and not sent if the Customer has already given Order feedback or the Order has no delivered at time. Each one is recorded.
_Avoid_: Survey, review request

**Delivered at**:
The moment an Order became `delivered`, recorded when it happens. Orders delivered before it was recorded have none and are never sent a Feedback request.

### Support

**Ticket**:
A Customer's request for help: a Subject, a Category, and a thread of Messages, shown to the Customer as a chat. Staff give it a Priority (Low, Normal, High, Urgent; Normal by default), may claim it (recorded as an opaque staff id plus a display-name snapshot), and may mark it Resolved. Its status is Open, On hold, Resolved or Completed; the Customer who opened it may close it (Completed) or tell us a Resolved Ticket is not fixed (back to Open), but cannot reopen a Completed one and starts a new Ticket instead; staff answer it from CREOMS. On hold means the Claimer is waiting on someone other than the Customer: the Customer sees "We're on it" and never the reason, and a new Customer Message returns the Ticket to Open at once. A Ticket may optionally reference one of the Customer's own Orders.
_Avoid_: Support request, case, conversation (alone)

**Category**:
One of a fixed list a Ticket is filed under at creation, chosen by the Customer: Order Issue, Payment Issue, Delivery Issue, Product Question, Account, or Other. Used by staff to triage.
_Avoid_: Type, tag

**Subject**:
The short, free-text summary line a Customer gives their Ticket, distinct from its Category.
_Avoid_: Title, headline

**Message**:
One entry in a Ticket's thread, sent by the Customer or by staff, permanent once sent — never edited or deleted. A Message may carry one image attachment.
_Avoid_: Follow-up, reply, comment
