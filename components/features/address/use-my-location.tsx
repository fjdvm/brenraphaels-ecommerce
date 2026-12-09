"use client";

import { LocateFixed } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { LocateError, locateAddress, type LocatedAddress } from "@/lib/address/locate";
import { trackedFetch } from "@/lib/loading-bar/store";

const FAILURE: Record<LocateError["reason"], string> = {
  unsupported: "Your browser can't share its location. Choose your area below.",
  denied: "Location access is off for this site. Choose your area below.",
  "not-found": "We couldn't find your area. Choose it below.",
};
export const FILLED_MESSAGE = "We filled in your address from your location. Check each field before saving.";

/**
 * A "Use my location" button for an address form. Each click looks the Customer's location up once and hands the matched
 * choices to `onLocated`, which fills the form and may return a message to show instead of the default one.
 */
export function UseMyLocation({
  onLocated,
  locate = () => locateAddress(trackedFetch),
}: {
  onLocated: (found: LocatedAddress) => string | undefined;
  locate?: () => Promise<LocatedAddress>;
}) {
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState<string>();

  async function click() {
    setLocating(true);
    setMessage(undefined);
    try {
      setMessage(onLocated(await locate()) ?? FILLED_MESSAGE);
    } catch (error) {
      setMessage(FAILURE[error instanceof LocateError ? error.reason : "not-found"]);
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button aria-busy={locating || undefined} disabled={locating} onClick={click} size="pill-sm" type="button" variant="pill-outline">
        {locating ? <Spinner /> : <LocateFixed aria-hidden className="size-4" />}
        {locating ? "Locating…" : "Use my location"}
      </Button>
      <p aria-live="polite" className="text-xs leading-normal tracking-[0.35px] text-body">{message}</p>
    </div>
  );
}
