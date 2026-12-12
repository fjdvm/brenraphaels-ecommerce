import { permanentRedirect } from "next/navigation";

/** Google is the only way into the shop (owner's decision, 2026-12-13): there is no email sign-up or password. */
export default function Page() {
  permanentRedirect("/signin");
}
