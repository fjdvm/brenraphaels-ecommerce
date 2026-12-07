/** How long a Careers account may go without an Application before the daily job deletes it (default 2 years). */
export const DEFAULT_ACCOUNT_RETENTION_YEARS = 2;

export function accountRetentionYears(env: Record<string, string | undefined> = process.env): number {
  const years = Number(env.CAREERS_ACCOUNT_RETENTION_YEARS);
  return Number.isFinite(years) && years >= 1 && years <= 20 ? Math.floor(years) : DEFAULT_ACCOUNT_RETENTION_YEARS;
}

/** The moment before which an account's last activity makes it dormant. */
export function accountCutoff(now: Date, years: number): Date {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff;
}

/** What a deleted account's profile row is reduced to when Applications must stay (the Application keeps its link). */
export const REMOVED_NAME = "[removed]";
export const removedEmail = (applicantId: string) => `removed-${applicantId}@removed.invalid`;
export const isRemovedEmail = (email: string) => /^removed-.+@removed\.invalid$/.test(email);
