import { after } from "next/server";
import { postToGateway } from "../gateway";

export type StaffList = "tickets" | "customers";

/**
 * Tells open CREOMS Tickets or Clients pages that their list changed, so they refetch it. Carries only the list's
 * name, never a record. Scheduled after commit; a failed signal is logged and can never fail the saved change.
 */
export function scheduleStaffListChanged(topic: StaffList): void {
  try {
    after(async () => {
      try {
        await postToGateway("/notifications/staff/changed", { topic }, `Staff ${topic} signal`);
      } catch (error) {
        console.error(`Staff ${topic} signal could not be sent`, error);
      }
    });
  } catch (error) {
    console.error(`Staff ${topic} signal could not be scheduled`, error);
  }
}
