CREATE TABLE IF NOT EXISTS "order_redelivery_fees" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"failed_delivery_id" text NOT NULL,
	"amount_in_centavos" integer NOT NULL,
	"xendit_invoice_id" text NOT NULL,
	"external_id" text NOT NULL,
	"invoice_url" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"paid_at" timestamp with time zone,
	"requested_by_id" text NOT NULL,
	"requested_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_redelivery_fees_status" CHECK ("order_redelivery_fees"."status" in ('waiting', 'paid', 'expired'))
);--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "order_redelivery_fees" ADD CONSTRAINT "order_redelivery_fees_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "order_redelivery_fees" ADD CONSTRAINT "order_redelivery_fees_failed_delivery_id_failed_deliveries_id_fk" FOREIGN KEY ("failed_delivery_id") REFERENCES "public"."failed_deliveries"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_redelivery_fees_order" ON "order_redelivery_fees" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_redelivery_fees_invoice" ON "order_redelivery_fees" USING btree ("xendit_invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_redelivery_fees_live" ON "order_redelivery_fees" USING btree ("failed_delivery_id") WHERE "order_redelivery_fees"."status" in ('waiting', 'paid');
