// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { MonthRange } from "../app/(careers)/careers/(portal)/profile/month-range";

afterEach(cleanup);

const range = () => (
  <MonthRange
    start={{ id: "s", label: "Started", name: "startedOn", defaultValue: "" }}
    end={{ id: "e", label: "Ended", name: "endedOn", defaultValue: "" }}
    endLabel="End date"
  />
);

test("shows at once that the end is before the start, and clears when fixed", () => {
  render(range());
  fireEvent.change(screen.getByLabelText("Started"), { target: { value: "2022-06" } });
  fireEvent.change(screen.getByLabelText("Ended"), { target: { value: "2021-01" } });
  expect(screen.getByRole("alert").textContent).toContain("End date can't be before the start date");
  fireEvent.change(screen.getByLabelText("Ended"), { target: { value: "2022-08" } });
  expect(screen.queryByRole("alert")).toBeNull();
});
