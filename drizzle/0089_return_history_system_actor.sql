-- epic-crms: a Return whose lot code IMS does not know is rejected automatically by the "Lot check" (owner's decision, 2026-12-08).
ALTER TABLE "order_return_history" DROP CONSTRAINT IF EXISTS "order_return_history_actor_type";
--> statement-breakpoint
ALTER TABLE "order_return_history" ADD CONSTRAINT "order_return_history_actor_type" CHECK ("actor_type" in ('customer','staff','system'));
