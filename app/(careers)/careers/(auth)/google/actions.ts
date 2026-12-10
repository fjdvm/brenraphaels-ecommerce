"use server";

import { redirect } from "next/navigation";

import type { GoogleStartState } from "@/app/(auth)/(signed-out)/google/actions";
import { careersGoogleAuth } from "@/lib/careers/auth";
import { careersGooglePaths } from "@/lib/careers/google-sign-in";
import { googleUrls } from "@/lib/customer/google-sign-in";
import { siteUrl } from "@/lib/site/site-url";

/** Continue with Google for an Applicant: sends the browser to Google's consent page, through Careers' Neon Auth. */
export async function startApplicantGoogle(): Promise<GoogleStartState> {
  let url: string;
  try {
    url = await careersGoogleAuth.start(googleUrls(siteUrl(), null, careersGooglePaths));
  } catch (error) {
    console.error("Applicant Google sign-in could not start at Neon Auth", error);
    return { message: "We couldn't reach Google right now. Please try again, or use your email." };
  }
  redirect(url);
}
