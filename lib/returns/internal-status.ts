import { z } from "zod";

import { staffAttribution } from "../validators/staff";
import { reopenNoteField, returnDecisionSchema } from "./returns";

const [approval, received, refund, decline] = returnDecisionSchema.options;
const staffDecisionSchema = z.discriminatedUnion("status", [
  approval.extend(staffAttribution.shape), received.extend(staffAttribution.shape),
  refund.extend(staffAttribution.shape),
  decline.extend(staffAttribution.shape),
]);

export function parseInternalReturnStatusUpdate(input: unknown) {
  const { staffId, staffName, ...decision } = staffDecisionSchema.parse(input);
  return { actor: { type: "staff" as const, id: staffId, name: staffName }, decision };
}

const staffReopenSchema = z.object({ reopenNote: reopenNoteField }).extend(staffAttribution.shape).strict();

/** Reopen for review: CREOMS sends who reopened it and their note; the status is always Requested. */
export function parseInternalReturnReopen(input: unknown) {
  const { staffId, staffName, reopenNote } = staffReopenSchema.parse(input);
  return { actor: { type: "staff" as const, id: staffId, name: staffName }, decision: { status: "requested" as const, reopenNote } };
}
