import { and, desc, eq } from "drizzle-orm";

import { getDatabase } from "../db";
import { orderLalamoveBookings } from "../db/schema";

/** How a delivery was proven: the courier's own record (owner's decision, 2026-12-06), never a photo Staff took. */
export type DeliveryProof = {
  courier: string;
  deliveredAt: Date | null;
  /** The courier's page for this delivery (Lalamove's share link). */
  link: string | null;
  /** Lalamove's proof-of-delivery photo, when the rider took one. */
  photo: string | null;
};

/** The proof of the Order's completed Lalamove booking; null when Lalamove did not deliver it. */
export async function loadDeliveryProof(orderId: number, db: ReturnType<typeof getDatabase> = getDatabase()): Promise<DeliveryProof | null> {
  const [booking] = await db.select().from(orderLalamoveBookings)
    .where(and(eq(orderLalamoveBookings.orderId, orderId), eq(orderLalamoveBookings.status, "COMPLETED")))
    .orderBy(desc(orderLalamoveBookings.createdAt)).limit(1);
  if (!booking) return null;
  return { courier: "Lalamove", deliveredAt: booking.completedAt, link: booking.shareLink, photo: booking.podImageUrl };
}
