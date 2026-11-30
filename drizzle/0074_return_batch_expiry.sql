ALTER TABLE "order_returns" DROP CONSTRAINT "order_returns_reason";--> statement-breakpoint
ALTER TABLE "order_returns" ADD COLUMN "batch_code" text;--> statement-breakpoint
ALTER TABLE "order_returns" ADD COLUMN "expiry_date" date;--> statement-breakpoint
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_reason" CHECK ("order_returns"."reason" in ('damaged','defective','spoiled','wrong item','other'));