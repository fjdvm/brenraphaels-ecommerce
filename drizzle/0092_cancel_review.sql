-- A Staff request to cancel a paid Order before dispatch waits for a Manager in CREOMS (owner's request, 2026-12-13): CREOMS
-- tells the storefront, so the Customer sees "Cancellation in review" with the reason until a Manager decides. The request
-- itself never changes the Order; the request id lets only the same request close it.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cancel_review_request_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cancel_review_reason" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cancel_review_at" timestamp with time zone;
