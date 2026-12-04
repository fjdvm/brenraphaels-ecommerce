import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { createTestDatabase } from "./helpers/test-database";

let client: PGlite;
beforeEach(async () => { client = await createTestDatabase(); });
afterEach(async () => { await client.close(); });

test("the database has no Senior/PWD table or order columns once migrated (#436)", async () => {
  const { rows: columns } = await client.query<{ column_name: string }>(
    `select column_name from information_schema.columns where table_name = 'orders' and (column_name like 'senior_pwd%' or column_name = 'approved_discount_in_centavos')`);
  expect(columns).toEqual([]);
  const { rows: [table] } = await client.query<{ found: string | null }>(`select to_regclass('public.senior_pwd_verifications')::text as found`);
  expect(table.found).toBeNull();
});
