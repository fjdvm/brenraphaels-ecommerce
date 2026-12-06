ALTER TABLE "order_redelivery_fees" ADD COLUMN IF NOT EXISTS "needs_manager_review" boolean DEFAULT false NOT NULL;
