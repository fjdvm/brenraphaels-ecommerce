import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CareersLogo } from "@/components/features/careers/careers-logo";

describe("Careers logo", () => {
  it.each([{}, { inverse: true }, { adaptive: true }])("rounds the logo mark like the shop header (%j)", (props) => {
    const html = renderToStaticMarkup(<CareersLogo {...props} />);
    expect(html).toMatch(/<img[^>]*class="[^"]*rounded-\[14px\][^"]*"/);
  });
});
