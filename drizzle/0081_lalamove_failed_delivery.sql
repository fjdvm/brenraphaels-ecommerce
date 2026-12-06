ALTER TABLE "failed_deliveries" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "failed_deliveries" ADD COLUMN IF NOT EXISTS "lalamove_booking_id" text;--> statement-breakpoint
ALTER TABLE "failed_deliveries" DROP CONSTRAINT IF EXISTS "failed_deliveries_source_check";--> statement-breakpoint
ALTER TABLE "failed_deliveries" ADD CONSTRAINT "failed_deliveries_source_check" CHECK ("failed_deliveries"."source" in ('staff', 'lalamove'));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "failed_deliveries_lalamove_booking" ON "failed_deliveries" USING btree ("lalamove_booking_id") WHERE "failed_deliveries"."lalamove_booking_id" is not null;
