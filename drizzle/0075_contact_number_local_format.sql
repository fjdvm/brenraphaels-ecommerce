-- One format for Customer contact numbers: +639XXXXXXXXX becomes 09XXXXXXXXX. Only numbers that
-- match the strict PH mobile form are touched.
UPDATE "customers" SET "contact_number" = '0' || substr("contact_number", 4) WHERE "contact_number" ~ '^\+639[0-9]{9}$';
