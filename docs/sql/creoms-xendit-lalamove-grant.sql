-- Lets CREOMS read the Xendit invoices and Lalamove bookings (migration 0071) so Staff see how an Order was paid and who the rider is.
-- Run once against the shared Neon database after migration 0071. Read-only: CREOMS never writes these tables; payments come from
-- Xendit's webhook and bookings go through the storefront's internal Lalamove route.

GRANT SELECT ON TABLE order_xendit_invoices TO creoms_readonly;
GRANT SELECT ON TABLE order_lalamove_bookings TO creoms_readonly;
