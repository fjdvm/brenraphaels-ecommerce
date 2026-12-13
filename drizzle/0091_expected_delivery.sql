-- When the Customer should receive a dispatched Order, set by Staff in CREOMS's dispatch dialog (owner's decision,
-- 2026-12-13: every dispatch is booked outside the system). Shown on the Customer's Delivery and My orders pages.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "expected_delivery_at" timestamp with time zone;
