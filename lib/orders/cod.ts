/**
 * Cash on Delivery is offered again (owner's decision, 2026-12-08, after being hidden on 2026-12-06): checkout lists it
 * beside GCash, Maya and bank through Xendit. Turning this off hides it again and refuses new COD Orders; Orders already
 * placed as COD keep showing as they are. Pure, so the browser can use it too.
 */
export const COD_ENABLED = true;

/** Why a stale page or a hand-made request asking for Cash on Delivery is refused. */
export const COD_OFF_MESSAGE = "Cash on Delivery isn't offered right now. Please pay online with GCash, Maya or bank.";
