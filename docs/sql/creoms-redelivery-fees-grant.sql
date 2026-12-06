-- Lets CREOMS read the redelivery fees (migration 0082) so the team is told when one is paid and the failed-delivery page shows its status.
-- Run once against the shared Neon database after migration 0082. Read-only: CREOMS never writes this table; a Manager sends a fee
-- through the storefront's internal redelivery-fee route, and Xendit's webhook marks it paid.

GRANT SELECT ON TABLE order_redelivery_fees TO creoms_readonly;
