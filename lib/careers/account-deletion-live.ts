import { removeNeonLogin } from "../neon-auth/management";
import { createAccountDeletion } from "./account-deletion";
import { getCareersDatabase } from "./db";
import { gatewayFileRemoval } from "./file-removal";

/**
 * The deletion wired to the real Careers database, file-storage and the Careers Neon Auth project (a separate Neon
 * Auth instance, ADR-0006). `CAREERS_NEON_PROJECT_ID` and `CAREERS_NEON_BRANCH_ID` name it; without them the login cannot be
 * removed, so the account is reported as pending and kept whole for the next try.
 */
export function liveAccountDeletion(env: Record<string, string | undefined> = process.env) {
  const login = { NEON_API_KEY: env.CAREERS_NEON_API_KEY ?? env.NEON_API_KEY, NEON_PROJECT_ID: env.CAREERS_NEON_PROJECT_ID, NEON_BRANCH_ID: env.CAREERS_NEON_BRANCH_ID };
  return createAccountDeletion(getCareersDatabase(), {
    files: gatewayFileRemoval(),
    removeLogin: (applicantId) => removeNeonLogin(applicantId, fetch, login),
  });
}
