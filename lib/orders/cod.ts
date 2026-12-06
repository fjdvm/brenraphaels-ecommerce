/**
 * Cash on Delivery is hidden, not retired (owner's decision, 2026-12-06): checkout offers only online payment
 * (GCash, Maya or bank through Xendit), and placing a COD Order is refused. Its code stays, switched off here,
 * so it can come back. Orders already placed as COD keep showing as they are. Pure, so the browser can use it too.
 */
export const COD_ENABLED = false;

/** Why a stale page or a hand-made request asking for Cash on Delivery is refused. */
export const COD_OFF_MESSAGE = "Cash on Delivery isn't offered right now. Please pay online with GCash, Maya or bank.";
