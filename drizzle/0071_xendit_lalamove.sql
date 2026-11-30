CREATE TABLE "order_lalamove_bookings" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"status" text NOT NULL,
	"share_link" text,
	"price_in_centavos" integer NOT NULL,
	"driver_id" text,
	"driver_name" text,
	"driver_plate" text,
	"driver_phone" text,
	"booked_by_id" text NOT NULL,
	"booked_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_xendit_invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"amount_in_centavos" integer NOT NULL,
	"status" text NOT NULL,
	"invoice_url" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_amount_in_centavos" integer,
	"payment_channel" text,
	"needs_manager_review" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_delivery_addresses" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "order_delivery_addresses" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "lalamove_quote_in_centavos" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "lalamove_quoted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_lalamove_bookings" ADD CONSTRAINT "order_lalamove_bookings_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_xendit_invoices" ADD CONSTRAINT "order_xendit_invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_lalamove_bookings_order" ON "order_lalamove_bookings" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_xendit_invoices_order" ON "order_xendit_invoices" USING btree ("order_id");