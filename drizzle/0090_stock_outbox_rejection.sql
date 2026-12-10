-- A stock outbox row the gateway keeps refusing as invalid is set aside instead of retried forever (it used up the
-- storefront's whole gateway budget, so file uploads and live updates were refused too).
ALTER TABLE "stock_outbox" ADD COLUMN IF NOT EXISTS "attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "stock_outbox" ADD COLUMN IF NOT EXISTS "last_error" text;
--> statement-breakpoint
ALTER TABLE "stock_outbox" ADD COLUMN IF NOT EXISTS "rejected_at" timestamp with time zone;
