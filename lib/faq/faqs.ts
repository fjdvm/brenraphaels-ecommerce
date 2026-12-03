import type { FaqGroup } from "./faq-search";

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
        question: "Do you accept Senior Citizen and PWD discounts?",
        answer: {
          paragraphs: [
            "Yes, we offer a 5% discount for Senior Citizens and PWD customers as a goodwill gesture. However, our products (Ube Jam and Ube Halaya) are not included under Basic Necessities and Prime Commodities (BNPC) based on the Price Act (Republic Act No. 7581) and DTI guidelines.",
            "Our discount policy is as follows:"
          ],
          bullets: [
            "5% discount per item",
            "1 item per valid ID",
            "For personal consumption only",
            "Add your Senior Citizen or PWD ID when you sign up, or later in Account settings",
            "Once our team verifies your ID, the discount is applied automatically at checkout"
          ],
          after: [
            "This policy is aligned with the Expanded Senior Citizens Act of 2010 (Republic Act No. 9994), which ensures that discounts are intended for the exclusive use and benefit of the customer and not for bulk purchase or resale."
          ]
        }
      },
      {
        question: "How can I place an order?",
        answer: {
          paragraphs: [
            "Orders are placed on this website. Sign in, add the products you want to your cart, choose your delivery address and drop a pin on the map, then pick how you want to pay.",
            "If you pay online with GCash, Maya or bank transfer, you pay on Xendit's secure page right after checkout. Your order is confirmed as soon as the payment goes through, and we email you a receipt.",
            "If you choose Cash on Delivery, our team confirms your order before we start preparing it.",
            "We deliver through Lalamove. You can follow your order, the rider and the map from My orders."
          ]
        }
      },
      {
        question: "Can I cancel my order?",
        answer: {
          paragraphs: [
            "Before you pay and before we start preparing it, you can ask to cancel from My orders. Our team confirms the cancellation.",
            "Once your order is paid, being prepared or on its way, open a Support ticket and our team will review it. If a paid order is cancelled, your payment is refunded through Xendit once a manager approves."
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
            "Cash on Delivery (COD)",
            "GCash, paid on Xendit's secure page",
            "Maya, paid on Xendit's secure page",
            "Online bank transfer, paid on Xendit's secure page"
          ],
          after: [
            "Online payments are confirmed automatically, so you never need to send us a payment screenshot. Your total, including the delivery fee and any discount, is fixed at checkout."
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
            "We deliver through Lalamove to the areas it serves",
            "The delivery fee is a live Lalamove quote for your pin, shown and fixed at checkout",
            "Orders above our free-delivery amount ship free; your cart shows how close you are",
            "Follow the rider on the map from My orders once your order is on its way",
            "Our products are perishable, so please make sure someone can receive the delivery"
          ]
        }
      }
    ]
  },
  {
    heading: "Returns & Refunds",
    faqs: [
      {
        question: "What if my order arrives damaged or spoiled?",
        answer: {
          paragraphs: [
            "Report it from My orders within 24 hours of delivery, with photos and a short video that show the batch code and expiry date. Once our team verifies it, we send a replacement or refund you through Xendit. You do not need to ship the item back.",
            "Please check your items before marking your order as received, because that ends the 24-hour window. See our Return & Refund Policy for the details."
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
