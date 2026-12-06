-- Lot code per returned item, and the IMS Stock Write-Off opened for it (owner's decision, 2026-12-06). Additive.
ALTER TABLE "order_return_items" ADD COLUMN IF NOT EXISTS "lot_code" text;--> statement-breakpoint
ALTER TABLE "order_return_items" ADD COLUMN IF NOT EXISTS "ims_write_off_state" text;--> statement-breakpoint
ALTER TABLE "order_return_items" ADD COLUMN IF NOT EXISTS "ims_write_off_number" text;--> statement-breakpoint
ALTER TABLE "order_return_items" ADD COLUMN IF NOT EXISTS "ims_write_off_error" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "order_return_items" ADD CONSTRAINT "order_return_items_ims_write_off_state"
    CHECK ("ims_write_off_state" in ('pending','sent','failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
-- Older Returns had one batch code for every item.
UPDATE "order_return_items" i SET "lot_code" = r."batch_code"
  FROM "order_returns" r WHERE r."id" = i."return_id" AND i."lot_code" IS NULL AND r."batch_code" IS NOT NULL;
