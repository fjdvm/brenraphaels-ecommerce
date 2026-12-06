/** Pure pay-first copy; no database, so client components may import it. */
import { COD_ENABLED } from "./cod";

/** Why an online (pay-first) Order cannot go ahead: its total needs the Delivery fee, and there is none yet. */
export const PAY_FIRST_NEEDS_QUOTE = `We couldn't get a delivery fee for your pin. Try again${COD_ENABLED ? ", or choose Cash on Delivery" : " in a moment"}.`;
