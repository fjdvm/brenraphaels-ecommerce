import type { FaqGroup } from "./faq-search";
import { COD_ENABLED } from "@/lib/orders/cod";
import { closedDay, storeSchedule } from "@/lib/site/store-info";

/** The questions customers ask most, grouped by topic. */
export const faqGroups: FaqGroup[] = [
  {
    heading: "Our Ube",
    faqs: [
      {
        question: "What is the difference between ube halaya and ube jam?",
        answer: {
          paragraphs: [
            "Ube Halaya: A traditional Filipino dessert with a thicker texture and a more balanced sweetness. It can be enjoyed on its own as a rich, satisfying treat.",
            "Ube Jam: Smoother and more spreadable, with a slightly sweeter taste. Perfect for pairing with bread, crackers, and other snacks."
          ]
        }
      },
      {
        question: "What is your shelf life?",
        answer: {
          paragraphs: [
            "Ube Halaya: 1–3 days at room temperature, and up to 30 days when refrigerated at 2–4°C.",
            "Ube Jam: Up to 3 weeks shelf life. It can stay at room temperature for up to 24 hours only."
          ]
        }
      },
      {
        question: "Why does ube sometimes appear pale in color?",
        answer: {
          paragraphs: [
            "We do not use artificial food coloring. The color of our ube reflects its natural origin, so variations in shade are normal and a sign of authenticity."
          ]
        }
      },
      {
        question: "Is your ube made from 100% real ube?",
        answer: {
          paragraphs: [
            "Yes, our products are made from real ube. We focus on delivering authentic flavor and quality, which is why we do not rely on artificial flavoring to achieve taste."
          ]
        }
      },
      {
        question: "What makes your ube products premium quality?",
        answer: {
          paragraphs: [
            "Our ube products are crafted using carefully selected ingredients and a consistent cooking process to ensure rich flavor, smooth texture, and high quality in every batch. We prioritize freshness and authenticity, which is why we maintain strict quality standards from production to packaging."
          ]
        }
      },
      {
        question: "Where do you source your raw ube?",
        answer: {
          paragraphs: [
            "Our raw ube is sourced from trusted farmers across different regions in the Philippines, including Pangasinan, Batangas, Mindanao, and Laguna. We are also currently coordinating with local farmer associations in Rizal to support and develop sustainable ube farming through direct partnerships and future planting initiatives."
          ]
        }
      }
    ]
  },
  {
    heading: "Ordering",
    faqs: [
      {
        question: "How can I place an order?",
        answer: {
          paragraphs: [
            "Orders are placed on this website. Sign in, add the products you want to your cart, tick the items you want to check out, choose your delivery address and drop a pin on the map, then pick how you want to pay.",
            "If you pay online with GCash, Maya or a bank or card, the button reads \"Pay\" with your total and takes you to Xendit's secure page. Your order is confirmed as soon as the payment goes through, and we email you a receipt.",
            ...(COD_ENABLED ? ["If you choose Cash on Delivery, our team confirms your order and its delivery fee before we start preparing it."] : []),
            "We deliver only within Metro Manila (NCR) and Rizal."
          ]
        }
      },
      {
        question: "How many of one item can I order?",
        answer: {
          paragraphs: [
            "Each item has a limit per order, set by our team, so one extra tap never turns into an order you did not mean. The + button on the product page and in your cart stops at that limit.",
            "If the limit is lowered while the item is already in your cart, your cart asks you to lower the quantity before you check out; nothing is removed for you. For a bigger order, please contact us."
          ]
        }
      },
      {
        question: "Do I need an account to order?",
        answer: {
          paragraphs: [
            "You can browse and fill a cart without signing in, but you need an account to place an order. Your cart moves to your account when you sign in.",
            "You can delete your account from Account settings once you have no order, refund request or ticket still in progress."
          ]
        }
      },
      {
        question: "Can I cancel my order?",
        answer: {
          paragraphs: [
            "It depends on where your order is in My orders:"
          ],
          bullets: [
            "To pay: cancel it yourself from My orders. It is cancelled at once and nothing is charged.",
            "To ship, before we start packing: send a cancel request from My orders. A manager reviews it, and if your order was paid, the refund goes back through Xendit. You can withdraw the request while it is waiting.",
            "Once packing has started: tap Contact us on the order to open a ticket, and our team will help.",
            "To receive and after: the order can no longer be cancelled. If something is wrong after delivery, see \"What if my order arrives damaged or spoiled?\""
          ]
        }
      },
      {
        question: "Do you accept Senior Citizen and PWD discounts?",
        answer: {
          paragraphs: [
            "Yes, but only for walk-in purchases at our store. Senior Citizen and PWD discounts are not available on online orders.",
            "To get the discount, buy in person and show your original Senior Citizen or PWD ID at the counter. Our products (Ube Jam and Ube Halaya) are not included under Basic Necessities and Prime Commodities (BNPC) based on the Price Act (Republic Act No. 7581) and DTI guidelines, so the discount is a goodwill gesture for personal consumption only."
          ]
        }
      }
    ]
  },
  {
    heading: "Payment",
    faqs: [
      {
        question: "Payment Methods",
        answer: {
          paragraphs: [
            "We accept the following payment options:"
          ],
          bullets: [
            ...(COD_ENABLED ? ["Cash on Delivery (COD), for orders whose items come to ₱1,000 or less"] : []),
            "GCash, paid on Xendit's secure page",
            "Maya, paid on Xendit's secure page",
            "Bank or card, paid on Xendit's secure page"
          ],
          after: [
            "Online payments are confirmed automatically, so you never need to send us a payment screenshot. For an online payment, your total, including the delivery fee, is fixed at checkout.",
            ...(COD_ENABLED ? ["With Cash on Delivery, the rider pays for your order up front and collects the payment from you on delivery. That is why Cash on Delivery is limited to orders of ₱1,000 and below. We confirm the delivery fee when we confirm your order; please prepare the exact amount for the rider."] : [])
          ]
        }
      },
      {
        question: "How long do I have to pay?",
        answer: {
          paragraphs: [
            "Pay before the deadline shown on your order. If you closed the payment page, open the order in My orders and tap Pay now to get back to Xendit.",
            "If the deadline passes without payment, the order is cancelled automatically, its items go back on sale, and we email you. You are welcome to place a new order. If a payment still goes through after that, our team reviews it and refunds it."
          ]
        }
      }
    ]
  },
  {
    heading: "Shipping",
    faqs: [
      {
        question: "Shipping & Delivery",
        answer: {
          bullets: [
            "We deliver within Metro Manila (NCR) and Rizal, by Lalamove, Grab or J&T Express",
            "For an online payment, the delivery fee is a live Lalamove quote for your pin, shown and fixed at checkout",
            "Orders over our free-delivery amount, shown at the top of every page, ship free",
            "Once your order is dispatched, it cannot come back to our warehouse, because our products are perishable. Please make sure someone is ready to receive it at your address"
          ]
        }
      },
      {
        question: "How do I track my order?",
        answer: {
          paragraphs: [
            "Open My orders. Once your order is on its way, tap Track Order to see the rider, the route and, after delivery, the proof of delivery. Orders sent by Grab or J&T Express show the courier details our team entered.",
            "Your order moves through To pay, To ship, To receive and Delivered. It becomes Completed when you tap \"I received my order\", when the refund window closes, or when a refund request on it is decided."
          ]
        }
      },
      {
        question: "What if my delivery fails?",
        answer: {
          paragraphs: [
            "We do not deliver the same order again. A failed delivery is cancelled and refunded through Xendit once a manager approves, and if you still want the items, please place a new order."
          ],
          bullets: [
            "If the failure was on our side or the courier's, such as damage in transit, you get a full refund.",
            "If the rider could not complete it because of the recipient, such as nobody home, a wrong address or a refused item, the items are refunded and the delivery fee is kept.",
            "If you paid online and the rider could not reach you, the failed delivery is on the receiver's side, since a dispatched order cannot come back to our warehouse. Nothing is refunded automatically. From the order in My orders you can still choose Request refund (the items are refunded and the delivery fee is kept), or Raise a ticket to talk with our staff about your order.",
            "If no rider can be found, we book the delivery again for you."
          ]
        }
      }
    ]
  },
  {
    heading: "Refunds",
    faqs: [
      {
        question: "What if my order arrives damaged or spoiled?",
        answer: {
          paragraphs: [
            "For an order paid online, request a refund from My orders within 24 hours of delivery. Please check your items before tapping \"I received my order\", because that ends the window. We do not send replacements; if you would like the item again, please place a new order. You do not need to ship the item back."
          ],
          bullets: [
            "Choose the reason: damaged, defective, spoiled, wrong item or other",
            "Add 1 to 3 photos and one short video that show the batch code and expiry date, and enter the expiry date",
            "Enter the lot code printed on each item. A code we cannot find for that product is declined automatically",
            "Enter the GCash, Maya or bank account the refund should go to",
            "Once our team verifies it, a manager approves the refund for the items and it is sent through Xendit"
          ],
          after: [
            "Damage caused by the courier after a proper handover is not covered. Cash on Delivery orders cannot be refunded this way. See our Refund Policy for the details."
          ]
        }
      }
    ]
  },
  {
    heading: "Help",
    faqs: [
      {
        question: "How do I get help with my order?",
        answer: {
          paragraphs: [
            "Open a ticket from Support in your account, or from the order itself in My orders. You can also chat with us on Messenger or Instagram.",
            `Our store hours are ${storeSchedule.map(({ days, hours }) => `${days}, ${hours}`).join("; ")}. ${closedDay}.`,
            "When our team is away, or a message has waited a while, our AI assistant may reply first. Its messages are signed \"AI assistant\". It only sees your own orders and our shop rules, it cannot change an order, and it passes refunds, discounts and anything that needs a decision to our team."
          ]
        }
      }
    ]
  }
];

/*
 * Store pickup is hidden for now (2026-12-04): checkout offers delivery only. To bring it back, add this group to faqGroups.
 *
 * const pickupFaqGroup: FaqGroup = {
 *   heading: "Pickup",
 *   faqs: [
 *     {
 *       question: "Store Pickup",
 *       answer: {
 *         bullets: [
 *           "Available for pre-orders and confirmed orders",
 *           "For paid orders, simply present your payment confirmation upon pickup",
 *           "For Cash on Delivery, payment will be collected upon pickup",
 *           "Please present your order confirmation for verification"
 *         ]
 *       }
 *     }
 *   ]
 * };
 */
