-- The online Senior/PWD discount is gone (#436): the shop gives it only to walk-in customers in the store.
-- Run only after the storefront (#437) and CREOMS (fjdvm/epic-crms#884) stopped reading these columns.
-- Older discounted Orders keep their final total in total_in_centavos, which every amount now reads.
-- Dropping senior_pwd_verifications deletes the stored ID hashes and review records on purpose.
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_verification_id";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_discount_in_centavos";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_limit_in_centavos";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_limit_per";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "approved_discount_in_centavos";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_allowance_used_in_centavos";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN IF EXISTS "senior_pwd_reduction_reason";--> statement-breakpoint
DROP TABLE IF EXISTS "senior_pwd_verifications";
