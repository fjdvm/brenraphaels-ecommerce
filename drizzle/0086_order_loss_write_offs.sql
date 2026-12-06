-- Company loss in IMS for written-off goods on refunded cancellations (epic-crms#913, owner's decision 2026-12-07). Additive.
ALTER TABLE "order_cancellations" ADD COLUMN IF NOT EXISTS "loss_reason" text;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "order_cancellations" ADD CONSTRAINT "order_cancellations_loss_reason"
    CHECK ("loss_reason" in ('lost-by-courier','kept-by-rider','perishable'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "order_loss_write_offs" (
  "cancellation_id" text NOT NULL REFERENCES "order_cancellations"("id"),
  "order_id" integer NOT NULL REFERENCES "orders"("id"),
  "line_id" text NOT NULL,
  "order_line_id" integer,
  "product_id" integer NOT NULL,
  "product_name" text NOT NULL,
  "quantity" integer NOT NULL,
  "source" text NOT NULL,
  "reason" text NOT NULL,
  "state" text DEFAULT 'pending' NOT NULL,
  "ims_number" text,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "order_loss_write_offs_cancellation_id_line_id_pk" PRIMARY KEY ("cancellation_id", "line_id"),
  CONSTRAINT "order_loss_write_offs_state" CHECK ("state" in ('pending','sent','failed')),
  CONSTRAINT "order_loss_write_offs_source" CHECK ("source" in ('failed-delivery','cancellation-after-dispatch'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_loss_write_offs_order" ON "order_loss_write_offs" ("order_id");
