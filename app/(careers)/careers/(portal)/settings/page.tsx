import type { Metadata } from "next";
import { Suspense } from "react";

import { CareersProfileSkeleton } from "@/app/(careers)/careers/_components/skeletons";
import { requireApplicant } from "@/lib/careers/current-applicant";
import { isCurrentEmployee, portalLoginUrl } from "@/lib/careers/current-employee";
import { getCareersDatabase } from "@/lib/careers/db";
import { createApplicantProfileStore } from "@/lib/careers/profile";

import { JobAlertsToggle } from "../profile/job-alerts-toggle";
import { DeleteAccountCard } from "./delete-account-card";

export const metadata: Metadata = { title: "Settings" };

async function SettingsContent() {
  const applicant = await requireApplicant();
  const database = getCareersDatabase();
  const [profile, employee] = await Promise.all([
    createApplicantProfileStore(database).find(applicant.userId),
    isCurrentEmployee(database, applicant.email),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2 border border-line bg-white p-6 sm:p-10" aria-labelledby="account-heading">
        <h2 id="account-heading" className="font-serif text-[22px] leading-[1.3] text-primary">Account</h2>
        <p className="text-xs tracking-[0.35px] text-muted">Signed in as</p>
        <p className="break-all text-sm font-medium tracking-[0.35px] text-ink" data-testid="account-email">{applicant.email}</p>
      </section>
      <JobAlertsToggle initial={profile?.jobAlertsOptIn ?? false} profileSaved={Boolean(profile)} />
      <DeleteAccountCard employee={employee ? { portalUrl: portalLoginUrl() } : undefined} />
    </div>
  );
}

/** The Applicant's own settings: Job alerts, and deleting the Careers account. */
export default function ApplicantSettingsPage() {
  return (
    <section className="mx-auto flex w-full max-w-[880px] flex-col gap-8 px-5 py-10 sm:px-10 lg:py-[60px]">
      <h1 className="font-serif text-[32px] leading-[1.2] text-primary sm:text-[40px]">Settings</h1>
      <Suspense fallback={<CareersProfileSkeleton />}>
        <SettingsContent />
      </Suspense>
    </section>
  );
}
