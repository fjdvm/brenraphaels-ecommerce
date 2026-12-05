import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { careersSession } from "@/lib/careers/auth";
import { emailedTokenField } from "@/lib/validators/careers";
import { BackLink } from "@/app/(careers)/careers/_components/back-link";
import { CareersFormSkeleton } from "@/app/(careers)/careers/_components/skeletons";

import { ConfirmApplicantEmail } from "./confirm-email";
import { ResendApplicantVerification } from "./resend-form";

async function VerifyApplicantEmailPageContent({ searchParams }: PageProps<"/careers/verify-email">) {
  const { token } = await searchParams;
  const parsedToken = emailedTokenField.safeParse(token);
  const back = <BackLink href="/careers" className="text-sm underline">Back</BackLink>;

  // An emailed link: the token is confirmed in the browser through a Server Action, never while rendering.
  if (parsedToken.success) return <section className="mx-auto max-w-md px-5 py-16 sm:px-8">{back}<ConfirmApplicantEmail token={parsedToken.data} /></section>;

  // The "Verify email" button on a gate has no token: an Applicant who is already verified moves on, the rest can ask for a new email.
  const session = await careersSession();
  if (session?.verified) redirect("/careers/profile");
  return (
    <section className="mx-auto max-w-md px-5 py-16 sm:px-8">
      {back}
      <h1 className="mt-8 font-serif text-4xl text-primary">Verify your email</h1>
      {session ? <ResendApplicantVerification email={session.email} /> : <><p className="mt-4 text-on-surface-variant">Sign in to request a new verification email.</p><Link className="mt-6 inline-block font-semibold text-primary underline" href="/careers/signin">Go to Applicant sign in</Link></>}
    </section>
  );
}

export default function VerifyApplicantEmailPage(props: PageProps<"/careers/verify-email">) {
  return (
    <Suspense fallback={<CareersFormSkeleton />}>
      <VerifyApplicantEmailPageContent {...props} />
    </Suspense>
  );
}
