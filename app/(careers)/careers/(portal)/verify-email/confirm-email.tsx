"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { confirmApplicantEmail, type ApplicantVerificationResult } from "./actions";

/** Confirms the emailed token once, from the browser, so the session cookie can be saved, then refreshes so the header and gates see it. */
export function ConfirmApplicantEmail({ token }: { token: string }) {
  const router = useRouter();
  const started = useRef(false);
  const [result, setResult] = useState<ApplicantVerificationResult | "loading">("loading");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    confirmApplicantEmail(token)
      .catch(() => "invalid" as const)
      .then((outcome) => {
        setResult(outcome);
        if (outcome === "verified") router.refresh();
      });
  }, [router, token]);

  if (result === "loading") return <><h1 className="mt-8 font-serif text-4xl text-primary">Verifying your email…</h1><p className="mt-4 text-on-surface-variant">One moment.</p></>;
  const verified = result === "verified";
  return (
    <>
      <h1 className="mt-8 font-serif text-4xl text-primary">{verified ? "Email verified" : "Verification link not valid"}</h1>
      <p className="mt-4 text-on-surface-variant">{verified ? "Your Applicant email is verified. You can now apply for jobs." : result === "expired" ? "This link has expired. Sign in to request another email." : "This link is invalid or was already used. Sign in to request another email."}</p>
      <Link className="mt-6 inline-block font-semibold text-primary underline" href={verified ? "/careers" : "/careers/signin"}>{verified ? "Browse open roles" : "Go to Applicant sign in"}</Link>
    </>
  );
}
