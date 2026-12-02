import type { AuditEvent } from "../audit/gateway";
import { customerIdentity, recordAudit } from "../audit/record";

/**
 * The durable audit path for the injected `audit` dependency of the profile, sign-up and account code, with the Customer
 * named by their real name rather than "Customer". Server-only: `profile-audit.ts` is reached by browser code (the sign-up
 * form's schema), and this pulls in the database.
 */
export const auditProfileEvent = async (event: AuditEvent) => {
  const who = event.actor.type === "customer" ? await customerIdentity(event.actor.id) : event.actor;
  await recordAudit({ ...event, actor: who, ...(event.subject?.type === "customer" ? { subject: who } : {}), target: event.target.type === "customer" ? who : event.target });
};
