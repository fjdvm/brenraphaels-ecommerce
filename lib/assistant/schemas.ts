import { z } from "zod";

import { chatMessageField, messageTextPattern, multilineTextField, recordIdField } from "../validators/fields";
import type { RejectionReason } from "./answer";
import { maxMessageLength, maxSummaryLength } from "./policy";

/** `POST /api/assistant/messages`: one Customer message, cleaned and checked before the assistant reads it. */
export const assistantMessageRequest = z.object({
  message: chatMessageField({ max: maxMessageLength }),
  chatId: recordIdField("Chat").optional(),
  pageOrderId: recordIdField("Order").optional(),
  pickedOrderId: recordIdField("Order").optional(),
}).strict();

/** `POST /api/assistant/handoff`: write the Handoff summary for this chat. */
export const handoffRequest = z.object({ chatId: recordIdField("Chat") }).strict();

/** `POST /api/assistant/handoff/send`: open the Ticket, with the Customer's own words when they wrote or edited the note. */
export const handoffSendRequest = z.object({
  chatId: recordIdField("Chat"),
  summary: multilineTextField("Note", {
    max: maxSummaryLength, optional: true, pattern: messageTextPattern, patternMessage: "Enter a note without invisible characters",
  }),
}).strict();

/** Which rejection a failed `message` check is: too short, too long, or characters a message can't hold. */
export function rejectionReasonFor(issue: z.core.$ZodIssue): RejectionReason {
  if (issue.code === "too_big") return "too_long";
  if (issue.code === "too_small" || issue.code === "invalid_type") return "empty";
  return "invalid_characters";
}
