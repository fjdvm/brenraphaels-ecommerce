import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  ContactNumberTakenError,
  createContactNumberStore,
  customerContactNumberSchema,
  updateCustomerContactNumber,
} from "../lib/customer/contact-number";
import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;

beforeEach(async () => {
  client = await createTestDatabase();
  await client.query(`
    insert into customers (id, first_name, last_name, full_name, email, contact_number, marketing_opt_in)
    values
      ('customer-1', 'Jane', 'Doe', 'Jane Doe', 'jane@example.com', '09171234567', true),
      ('customer-2', 'John', 'Doe', 'John Doe', 'john@example.com', '09181112222', false)
  `);
});

afterEach(async () => {
  await client.close();
});

function contactNumberStore() {
  return createContactNumberStore(drizzle(client));
}

describe("Customer Contact number", () => {
  test.each(["+639171234567", "+63 917 123 4567", "0917-123-4567", "09171234567"])(
    "saves %s in the one local format",
    (contactNumber) => {
      expect(customerContactNumberSchema.parse({ contactNumber })).toEqual({ contactNumber: "09171234567" });
    },
  );

  test("changes a Customer's Contact number", async () => {
    await updateCustomerContactNumber(
      { contactNumber: "+63 917 555 0101" },
      { userId: "customer-1", contactNumberStore: contactNumberStore() },
    );

    expect(
      await client.query("select contact_number from customers where id = 'customer-1'"),
    ).toMatchObject({ rows: [{ contact_number: "09175550101" }] });
  });

  test("rejects an invalid Contact number", async () => {
    await expect(
      updateCustomerContactNumber(
        { contactNumber: "12345" },
        { userId: "customer-1", contactNumberStore: contactNumberStore() },
      ),
    ).rejects.toThrow("Enter a valid PH mobile number");

    expect(
      await client.query("select contact_number from customers where id = 'customer-1'"),
    ).toMatchObject({ rows: [{ contact_number: "09171234567" }] });
  });

  test.each(["09181112222", "+63 918 111 2222"])(
    "refuses %s, another Customer's number, and keeps both numbers",
    async (contactNumber) => {
      await expect(
        updateCustomerContactNumber({ contactNumber }, { userId: "customer-1", contactNumberStore: contactNumberStore() }),
      ).rejects.toBeInstanceOf(ContactNumberTakenError);

      expect((await client.query("select id, contact_number from customers order by id")).rows).toEqual([
        { id: "customer-1", contact_number: "09171234567" },
        { id: "customer-2", contact_number: "09181112222" },
      ]);
    },
  );

  test("refuses the number of a deleted account too", async () => {
    await client.query("update customers set deleted_at = now() where id = 'customer-2'");

    await expect(
      updateCustomerContactNumber({ contactNumber: "09181112222" }, { userId: "customer-1", contactNumberStore: contactNumberStore() }),
    ).rejects.toBeInstanceOf(ContactNumberTakenError);
  });

  test("lets a Customer save their own number again", async () => {
    await expect(
      updateCustomerContactNumber({ contactNumber: "09171234567" }, { userId: "customer-1", contactNumberStore: contactNumberStore() }),
    ).resolves.toBeUndefined();
  });

  test("changes only the signed-in Customer's Contact number", async () => {
    await updateCustomerContactNumber(
      { contactNumber: "09175550101" },
      { userId: "customer-1", contactNumberStore: contactNumberStore() },
    );

    expect(
      await client.query("select id, contact_number from customers order by id"),
    ).toMatchObject({
      rows: [
        { id: "customer-1", contact_number: "09175550101" },
        { id: "customer-2", contact_number: "09181112222" },
      ],
    });
  });
});

describe("Customer Contact number audit", () => {
  test("records field names only, and nothing when unchanged", async () => {
    const audit = vi.fn(async () => {});
    await updateCustomerContactNumber(
      { contactNumber: "09171234567" },
      { userId: "customer-1", contactNumberStore: contactNumberStore(), audit },
    );
    expect(audit).not.toHaveBeenCalled();

    await updateCustomerContactNumber(
      { contactNumber: "09175550101" },
      { userId: "customer-1", contactNumberStore: contactNumberStore(), audit },
    );
    expect(audit).toHaveBeenCalledTimes(1);
    const event = (audit.mock.calls[0] as unknown as [Record<string, string>])[0];
    expect(event.action).toBe("customer.profile_updated");
    expect(event.description).toBe("Profile updated: contactNumber");
    expect(JSON.stringify(event)).not.toContain("0917555");
  });
});
