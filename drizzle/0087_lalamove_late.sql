-- Lalamove rider, failed and late delivery emails (epic-crms#920). Additive.
-- The vehicle the booking was quoted for (Rider assigned email), when the rider picked the goods up and the estimated
-- arrival worked out then, and the one late mark per delivery that the late check sets (Delayed email, team alert).
ALTER TABLE "order_lalamove_bookings" ADD COLUMN IF NOT EXISTS "service_type" text;--> statement-breakpoint
ALTER TABLE "order_lalamove_bookings" ADD COLUMN IF NOT EXISTS "picked_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_lalamove_bookings" ADD COLUMN IF NOT EXISTS "estimated_arrival_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_lalamove_bookings" ADD COLUMN IF NOT EXISTS "late_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_lalamove_bookings" ADD COLUMN IF NOT EXISTS "late_reason" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "order_lalamove_bookings" ADD CONSTRAINT "order_lalamove_bookings_late_reason"
    CHECK ("late_reason" in ('no-pickup','past-eta'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- One late mark per delivery: an Order's bookings are one delivery, so a second booking never marks it late again.
CREATE UNIQUE INDEX IF NOT EXISTS "order_lalamove_bookings_one_late" ON "order_lalamove_bookings" ("order_id") WHERE "late_at" IS NOT NULL;
