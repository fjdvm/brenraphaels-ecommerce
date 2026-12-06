ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "delivery_fee_kept_in_centavos" integer;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "delivery_fee_kept_reason" text;
