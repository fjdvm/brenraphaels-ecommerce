// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";

import { CharacterCount, useCharacterCount } from "@/components/ui/character-count";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";

afterEach(cleanup);

function Note() {
  const [noteLength, noteField] = useCharacterCount<HTMLTextAreaElement>();
  return (
    <form>
      <textarea aria-label="Note" maxLength={12} {...noteField} />
      <CharacterCount length={noteLength} max={12} />
      <button type="reset">Reset</button>
    </form>
  );
}

test("a text field shows how many characters are typed out of its limit", async () => {
  render(<Note />);
  expect(screen.getByTestId("character-count").textContent).toBe("0/12");
  await userEvent.type(screen.getByLabelText("Note"), "Hello");
  expect(screen.getByTestId("character-count").textContent).toBe("5/12");
});

test("the count stops at the limit and follows a form reset", async () => {
  render(<Note />);
  const field = screen.getByLabelText("Note") as HTMLTextAreaElement;
  await userEvent.type(field, "a much longer note than allowed");
  expect(field.value).toHaveLength(12);
  expect(screen.getByTestId("character-count").textContent).toBe("12/12");
  fireEvent.click(screen.getByRole("button", { name: "Reset" }));
  await waitFor(() => expect(screen.getByTestId("character-count").textContent).toBe("0/12"));
});

test("a modal has no corner close button; it closes with its own button", async () => {
  render(
    <Dialog defaultOpen>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>Choose a Size</DialogTitle>
        <DialogClose>Cancel</DialogClose>
      </DialogContent>
    </Dialog>,
  );
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Choose a Size")).toBeNull();
});
