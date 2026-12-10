/**
 * Why someone who works here now cannot delete their Careers account. Delete account turns on again once their Portal
 * account is deleted (and HRMS no longer lists them as a current Employee). Kept apart from current-employee.ts so the
 * browser can show it without pulling in the database code.
 */
export const employeeDeletionMessage =
  "This email has an employee account in the Portal, so this Careers account can’t be deleted while you work with us. Delete account turns on once your Portal account is deleted.";
