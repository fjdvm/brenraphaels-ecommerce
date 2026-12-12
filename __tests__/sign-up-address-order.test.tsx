import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { DeliveryFields } from "../components/features/auth/customer-details-fields";

describe("Sign-up delivery address", () => {
  test("asks for the Barangay before the Street (owner's request, 2026-12-12)", () => {
    const markup = renderToStaticMarkup(<DeliveryFields errors={{}} provinces={["Metro Manila"]} />);
    expect(markup.search(/name="barangay"/)).toBeGreaterThan(-1);
    expect(markup.search(/name="barangay"/)).toBeLessThan(markup.search(/name="street"/));
  });
});
