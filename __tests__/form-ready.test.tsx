// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";

import { confirmedPasswordMatches, useFormReady, useSubmitReady } from "@/hooks/use-form-ready";

afterEach(cleanup);

function SignUp({ hideSecondStep = false }: { hideSecondStep?: boolean }) {
  const [ready, ref] = useFormReady({ extra: confirmedPasswordMatches });
  return (
    <form ref={ref}>
      <input aria-label="Name" name="name" required />
      <input aria-label="Password" name="password" required type="password" />
      <input aria-label="Confirm password" name="confirmPassword" required type="password" />
      <div hidden={hideSecondStep}>
        <input aria-label="Street" name="street" required />
      </div>
      <input aria-label="I accept the terms" name="terms" required type="checkbox" />
      <button disabled={!ready} type="submit">Sign up</button>
    </form>
  );
}

const signUp = () => screen.getByRole("button", { name: "Sign up" }) as HTMLButtonElement;

test("the button stays disabled until every required field is filled and the terms are accepted", async () => {
  render(<SignUp />);
  expect(signUp().disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("Name"), "Jane");
  await userEvent.type(screen.getByLabelText("Password"), "Password1!");
  await userEvent.type(screen.getByLabelText("Confirm password"), "Password1!");
  await userEvent.type(screen.getByLabelText("Street"), "1 Ube St");
  expect(signUp().disabled).toBe(true);
  await userEvent.click(screen.getByLabelText("I accept the terms"));
  expect(signUp().disabled).toBe(false);
  await userEvent.click(screen.getByLabelText("I accept the terms"));
  expect(signUp().disabled).toBe(true);
});

test("spaces alone do not fill a field, and the passwords must match", async () => {
  render(<SignUp hideSecondStep />);
  await userEvent.type(screen.getByLabelText("Name"), "   ");
  await userEvent.type(screen.getByLabelText("Password"), "Password1!");
  await userEvent.type(screen.getByLabelText("Confirm password"), "Password2!");
  await userEvent.click(screen.getByLabelText("I accept the terms"));
  expect(signUp().disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("Name"), "Jane");
  expect(signUp().disabled).toBe(true);
  await userEvent.clear(screen.getByLabelText("Confirm password"));
  await userEvent.type(screen.getByLabelText("Confirm password"), "Password1!");
  // The hidden step's empty Street does not hold the button back.
  expect(signUp().disabled).toBe(false);
});

function OwnFormButton() {
  const [ready, ref] = useSubmitReady();
  return <button disabled={!ready} ref={ref} type="submit">Send</button>;
}

test("a submit button can watch its own form", async () => {
  render(
    <form>
      <input aria-label="Email" name="email" required type="email" />
      <OwnFormButton />
    </form>,
  );
  const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("Email"), "not-an-email");
  expect(send.disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("Email"), "@example.com");
  expect(send.disabled).toBe(false);
});
