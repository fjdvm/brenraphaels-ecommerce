CREATE TABLE "order_refunds" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"customer_id" text NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"amount_in_centavos" integer NOT NULL,
	"rail" text NOT NULL,
	"status" text NOT NULL,
	"xendit_invoice_id" text,
	"xendit_id" text,
	"destination_method" text,
	"destination_masked" text,
	"payout_channel" text,
	"failure_reason" text,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"approved_by_name" text NOT NULL,
	"proof_file_id" text,
	"manual_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "order_refunds_source_check" CHECK ("order_refunds"."source" in ('cancellation','dispatched-cancellation','return')),
	CONSTRAINT "order_refunds_rail_check" CHECK ("order_refunds"."rail" in ('xendit-refund','xendit-payout','manual')),
	CONSTRAINT "order_refunds_status_check" CHECK ("order_refunds"."status" in ('waiting-destination','pending','succeeded','failed','manual-done')),
	CONSTRAINT "order_refunds_destination_check" CHECK ("order_refunds"."destination_method" in ('gcash','maya','bank-transfer')),
	CONSTRAINT "order_refunds_amount" CHECK ("order_refunds"."amount_in_centavos" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_refunds" ADD CONSTRAINT "order_refunds_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_refunds_source" ON "order_refunds" USING btree ("source","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_refunds_xendit" ON "order_refunds" USING btree ("xendit_id") WHERE "order_refunds"."xendit_id" is not null;--> statement-breakpoint
CREATE INDEX "order_refunds_order" ON "order_refunds" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_refunds_customer_status" ON "order_refunds" USING btree ("customer_id","status");--> statement-breakpoint
-- Refunds sent by hand before order_refunds existed, so Transactions lists every refund. Safe to run twice.
INSERT INTO "order_refunds" ("id", "order_id", "customer_id", "source", "source_id", "amount_in_centavos", "rail", "status", "destination_method", "approved_by_name", "proof_file_id", "manual_reference", "created_at", "updated_at", "settled_at")
SELECT 'ref_return_' || r."id", r."order_id", o."customer_id", 'return', r."id"::text, r."refund_amount_in_centavos", 'manual', 'manual-done', r."refund_paid_method", 'Recorded before Xendit refunds', r."refund_proof_file_id", r."refund_reference", coalesce(r."refunded_at", r."requested_at"), now(), coalesce(r."refunded_at", r."requested_at")
FROM "order_returns" r JOIN "orders" o ON o."id" = r."order_id"
WHERE r."status" = 'refunded' AND coalesce(r."refund_amount_in_centavos", 0) > 0
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "order_refunds" ("id", "order_id", "customer_id", "source", "source_id", "amount_in_centavos", "rail", "status", "destination_method", "approved_by_name", "proof_file_id", "created_at", "updated_at", "settled_at")
SELECT 'ref_cancel_' || c."id", c."order_id", o."customer_id", 'dispatched-cancellation', c."id", coalesce(o."total_in_centavos", o."subtotal_in_centavos" - coalesce(o."approved_discount_in_centavos", 0) + coalesce(o."delivery_fee_in_centavos", 0)), 'manual', 'manual-done',
  CASE WHEN c."refund_method" IN ('gcash','maya','bank-transfer') THEN c."refund_method" END, coalesce(c."settled_by_name", 'Recorded before Xendit refunds'), c."refund_proof_file_id", coalesce(c."settled_at", c."created_at"), now(), coalesce(c."settled_at", c."created_at")
FROM "order_cancellations" c JOIN "orders" o ON o."id" = c."order_id"
WHERE c."status" = 'cancelled' AND c."refund_proof_file_id" IS NOT NULL
  AND coalesce(o."total_in_centavos", o."subtotal_in_centavos" - coalesce(o."approved_discount_in_centavos", 0) + coalesce(o."delivery_fee_in_centavos", 0)) > 0
ON CONFLICT DO NOTHING;
