"use server";

import { redirect } from "next/navigation";

import { googleUrls } from "@/lib/customer/google-sign-in";
import { neonGoogleAuth } from "@/lib/neon-auth/server";
import { siteUrl } from "@/lib/site/site-url";

export type GoogleStartState = { message?: string };

/** Continue with Google: sends the browser to Google's consent page, through Neon Auth. */
export async function startGoogle(_previous: GoogleStartState, formData: FormData): Promise<GoogleStartState> {
  const next = formData.get("next");
  let url: string;
  try {
    url = await neonGoogleAuth.start(googleUrls(siteUrl(), typeof next === "string" ? next : null));
  } catch (error) {
    console.error("Google sign-in could not start at Neon Auth", error);
    return { message: "We couldn't reach Google right now. Please try again, or use your email." };
  }
  redirect(url);
}
