// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import { Button } from "@/components/ui/button";

afterEach(cleanup);

describe("Button loading", () => {
  test("shows the spinning circle, disables the button and marks it busy, its name unchanged", () => {
    render(<Button loading>Sending…</Button>);
    const button = screen.getByRole("button", { name: "Sending…" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByTestId("spinner").getAttribute("class")).toContain("animate-spin");
  });

  test("shows no spinner and stays enabled when not loading", () => {
    render(<Button>Send</Button>);
    expect(screen.queryByTestId("spinner")).toBeNull();
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("button").hasAttribute("aria-busy")).toBe(false);
  });

  test("keeps the button disabled for its own reason while not loading", () => {
    render(<Button disabled>Send</Button>);
    expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);
  });
});
