-- Refunds are sent by hand (owner's decision, 2026-12-13): a Manager approves a refund request, sends the money outside the
-- system, and marks it Refunded with the amount sent. The refund keeps the full account it is sent to, so the Manager can pay
-- it, and the name of the Manager who marked it.
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "destination_account_name" text;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "destination_account_number" text;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "destination_bank_name" text;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "destination_source" text;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD COLUMN IF NOT EXISTS "recorded_by_name" text;
