-- One contact number per Customer. Two numbers were shared: the account with Orders keeps each one,
-- and the others get their own numbers (owner's decision, 2026-12-04). A Customer can change theirs in
-- Profile settings. Each row is matched on its id and its old number, so a later change is never undone.
UPDATE "customers" SET "contact_number" = '09123456790' WHERE "id" = 'cbaed405-d638-494e-ba7e-f02867fcd809' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09123456791' WHERE "id" = 'c4aadc03-f63b-4cfc-95ab-282856b29ddb' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09123456792' WHERE "id" = 'b51179d6-c168-4f62-b932-0dff1c11df62' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09123456793' WHERE "id" = '5a74df66-b8a4-43cf-86ae-c0fe8173e5e3' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09123456794' WHERE "id" = '0ab5e2e7-b17b-41fa-b922-bb7c77d022d6' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09123456795' WHERE "id" = '0f2c117e-d375-48d6-89f3-3dd550e99083' AND "contact_number" = '09123456789';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09297787290' WHERE "id" = 'a6dc0bf5-8b35-4f7f-9d9a-f4881308065a' AND "contact_number" = '09297787289';--> statement-breakpoint
UPDATE "customers" SET "contact_number" = '09297787291' WHERE "id" = '9f676419-5403-40f0-98a4-4111843aaee6' AND "contact_number" = '09297787289';--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_contact_number_unique" UNIQUE("contact_number");
