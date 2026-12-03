import { readFile } from "node:fs/promises";
import path from "node:path";

import { expect, test } from "vitest";

import { createTestDatabase } from "./helpers/test-database";

test("the migration rewrites +63 contact numbers in the local format and leaves the rest", async () => {
  const client = await createTestDatabase();
  try {
    await client.query(`
      insert into customers (id, first_name, last_name, full_name, email, contact_number, marketing_opt_in) values
        ('a', 'A', 'A', 'A A', 'a@example.com', '+639123456789', false),
        ('b', 'B', 'B', 'B B', 'b@example.com', '09297787289', false),
        ('c', 'C', 'C', 'C C', 'c@example.com', '+14155550100', false)
    `);
    const sql = await readFile(path.join(__dirname, "../drizzle/0075_contact_number_local_format.sql"), "utf8");
    await client.exec(sql);
    const { rows } = await client.query("select id, contact_number from customers where id in ('a','b','c') order by id");
    expect(rows).toEqual([
      { id: "a", contact_number: "09123456789" },
      { id: "b", contact_number: "09297787289" },
      { id: "c", contact_number: "+14155550100" },
    ]);
  } finally {
    await client.close();
  }
});
