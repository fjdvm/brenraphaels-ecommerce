import { optionalTextField } from "../validators/fields";

/**
 * The relationships HRMS accepts for an Employee's emergency contact, in its order (`RELATIONSHIPS` in the HRMS
 * `lib/employee-fields.ts`). Careers offers only these, so what it sends always passes HRMS validation.
 * `__tests__/careers-relationships.test.ts` fails if this list drifts from HRMS's.
 */
export const RELATIONSHIPS = ["Spouse", "Partner", "Parent", "Child", "Sibling", "Grandparent", "Relative", "Guardian", "Friend", "Other"] as const;

export const relationshipMessage = "Choose a relationship from the list";

/** Optional: empty stays empty; anything else must be one of the options above. */
export const relationshipField = optionalTextField({ max: 50, pattern: /^[\p{L}\p{M}\s'.-]+$/u, patternMessage: relationshipMessage })
  .refine((value) => value === "" || (RELATIONSHIPS as readonly string[]).includes(value), relationshipMessage);
