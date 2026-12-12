import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("@/app/actions", () => ({ signOut: async () => {} }));

import { SessionNav } from "../components/shared/session-nav";

describe("Session navigation", () => {
  test("shows the initials avatar and first name, with the notifications bell and account menu, for a complete Customer", async () => {
    const markup = renderToStaticMarkup(
      <SessionNav
        visitor={{
          state: "customer",
          customer: {
            userId: "login-1",
            firstName: "Jane",
            middleName: null,
            lastName: "Doe",
            fullName: "Jane Doe",
            email: "jane@example.com",
            contactNumber: "09171234567",
            addresses: [],
          },
        }}
      />,
    );

    expect(markup).toContain('href="/cart"');
    expect(markup).toContain('href="/profile/notifications"');
    expect(markup).toContain("JD");
    expect(markup).toContain("Jane");
    for (const href of ["/profile/orders", "/support", "/profile/addresses", "/profile/settings"]) {
      expect(markup).toContain(`href="${href}"`);
    }
    expect(markup).toContain("Sign out");
  });

  test("keeps profile access for a Visitor who needs details", async () => {
    const markup = renderToStaticMarkup(
      <SessionNav
        visitor={{
          state: "needs-details",
          userId: "login-1",
          email: "jane@example.com",
          fullName: "Jane Doe",
        }}
      />,
    );

    expect(markup).toContain('href="/cart"');
    expect(markup).toContain('href="/profile"');
    expect(markup).not.toContain("Sign out");
  });

  test("keeps the Cart for a signed-out Visitor", async () => {
    const markup = renderToStaticMarkup(<SessionNav visitor={{ state: "signed-out" }} />);

    expect(markup).toContain('href="/cart"');
  });
});

describe("Session navigation at the foot of the small-screen menu", () => {
  test("a signed-out Visitor gets only Sign in (Google is the only way in), and no cart", () => {
    const markup = renderToStaticMarkup(<SessionNav visitor={{ state: "signed-out" }} showCart={false} />);

    expect(markup).toContain('href="/signin"');
    expect(markup).not.toContain('href="/signup"');
    expect(markup).not.toContain("Create an account");
    expect(markup).not.toContain('href="/cart"');
  });

  test("a Visitor who needs details is sent to finish their profile", () => {
    const markup = renderToStaticMarkup(
      <SessionNav visitor={{ state: "needs-details", userId: "login-1", email: "jane@example.com", fullName: "Jane Doe" }} showCart={false} />,
    );

    expect(markup).toContain('href="/profile"');
    expect(markup).toContain("Finish your profile");
  });
});
