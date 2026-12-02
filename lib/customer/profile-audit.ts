import type { AuditEvent } from "../audit/gateway";
import { customerIdentity, recordAudit } from "../audit/record";

/** Names of the keys whose value differs. Only names are ever returned, never values. */
export function changedFieldNames<T extends Record<string, unknown>>(
  before: Partial<T>,
  after: T,
): string[] {
  return (Object.keys(after) as (keyof T & string)[]).filter(
    (key) => (before[key] ?? null) !== (after[key] ?? null),
  );
}

/**
 * Records one "profile updated" Audit Event listing the names of the fields
 * that changed, never their values. Nothing is recorded when nothing changed.
 * A failure never fails the update.
 */
export async function recordProfileUpdated(
  fields: string[],
  dependencies: {
    userId: string;
    audit?: (event: AuditEvent) => Promise<void>;
  },
  action = "customer.profile_updated",
) {
  if (fields.length === 0 || !dependencies.audit) return;
  const customer = { type: "customer", id: dependencies.userId, display_name: "Customer" };
  try {
    await dependencies.audit({
      source: "Ecommerce",
      action,
      outcome: "success",
      actor: customer,
      subject: customer,
      target: customer,
      description: `${action === "customer.address_updated" ? "Address" : "Profile"} updated: ${fields.join(", ")}`,
      metadata: { fields },
      occurred_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Profile updated audit event failed", error);
  }
}

/** The durable path, with the Customer named by their real name rather than "Customer". */
export const auditProfileEvent = async (event: AuditEvent) => {
  const who = event.actor.type === "customer" ? await customerIdentity(event.actor.id) : event.actor;
  await recordAudit({ ...event, actor: who, ...(event.subject?.type === "customer" ? { subject: who } : {}), target: event.target.type === "customer" ? who : event.target });
};
