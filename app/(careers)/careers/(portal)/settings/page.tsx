import type { Metadata } from "next";
import { Suspense } from "react";

import { CareersProfileSkeleton } from "@/app/(careers)/careers/_components/skeletons";
import { requireApplicant } from "@/lib/careers/current-applicant";
import { getCareersDatabase } from "@/lib/careers/db";
import { createApplicantProfileStore } from "@/lib/careers/profile";

import { JobAlertsToggle } from "../profile/job-alerts-toggle";
import { DeleteAccountCard } from "./delete-account-card";

export const metadata: Metadata = { title: "Settings" };

async function SettingsContent() {
  const applicant = await requireApplicant();
  const profile = await createApplicantProfileStore(getCareersDatabase()).find(applicant.userId);
  return (
    <div className="flex flex-col gap-6">
      <JobAlertsToggle initial={profile?.jobAlertsOptIn ?? false} profileSaved={Boolean(profile)} />
      <DeleteAccountCard />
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
