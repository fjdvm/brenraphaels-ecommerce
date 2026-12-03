"use server";

import { allowAuthAttempt } from "@/lib/customer/auth-rate-limit";
import { validateIdPhoto } from "./id-fields";
import { readIdPhotoWithModel, type IdPhotoFields } from "./id-photo-ai";

export type IdPhotoReading = ({ ok: true } & IdPhotoFields) | { ok: false; unavailable: true };

/**
 * Reads a chosen ID photo on the server so the Senior/PWD fields fill themselves (sign-up, complete-profile and Account
 * settings, so signed-out visitors too). Rate-limited per address. Nothing is stored or logged; any failure answers
 * `unavailable` and the browser reads the photo itself instead.
 */
export async function readSeniorPwdIdPhoto(formData: FormData): Promise<IdPhotoReading> {
  const photo = formData.get("photo");
  if (!(photo instanceof File)) return { ok: false, unavailable: true };
  try {
    validateIdPhoto(photo);
  } catch {
    return { ok: false, unavailable: true };
  }
  if (!(await allowAuthAttempt("senior-pwd-read"))) return { ok: false, unavailable: true };
  try {
    const fields = await readIdPhotoWithModel({ bytes: new Uint8Array(await photo.arrayBuffer()), mediaType: photo.type });
    return { ok: true, ...fields };
  } catch {
    return { ok: false, unavailable: true };
  }
}
