import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { currentEmployeeMessage, isCurrentEmployee, portalLoginUrl } from "../lib/careers/current-employee";

let client: PGlite;

/** The HRMS columns Careers reads (HRMS owns and migrates these tables in the shared database). */
async function hrmsTables() {
  await client.exec(`
    create table hrms_employees (id integer generated always as identity primary key, email text not null, status text not null);
    create table hrms_account_requests (id integer generated always as identity primary key, employee_id integer not null references hrms_employees(id), status text not null, work_email text not null);
  `);
}
async function employee(email: string, status = "Regular") {
  return (await client.query<{ id: number }>(`insert into hrms_employees (email, status) values ($1, $2) returning id`, [email, status])).rows[0].id;
}
const check = (email: string) => isCurrentEmployee(drizzle(client), email);

beforeEach(() => { client = new PGlite(); });
afterEach(async () => { await client.close(); vi.unstubAllEnvs(); });

describe("a current Employee", () => {
  test("is someone Onboarding, Probationary or Regular with this email; someone who left can apply again", async () => {
    await hrmsTables();
    for (const status of ["Onboarding", "Probationary", "Regular", "Resigned", "Terminated", "AWOL"]) await employee(`${status.toLowerCase()}@example.com`, status);

    for (const status of ["Onboarding", "Probationary", "Regular"]) expect(await check(`${status.toLowerCase()}@example.com`)).toBe(true);
    for (const status of ["Resigned", "Terminated", "AWOL"]) expect(await check(`${status.toLowerCase()}@example.com`)).toBe(false);
    expect(await check("someone.else@example.com")).toBe(false);
  });

  test("matches the email whatever its case or surrounding spaces", async () => {
    await hrmsTables();
    await employee(" Jude.Nitram@Example.com");

    expect(await check("jude.nitram@example.com")).toBe(true);
    expect(await check("JUDE.NITRAM@EXAMPLE.COM ")).toBe(true);
  });

  test("matches the work email of a live Portal account request, but not a cancelled or declined one", async () => {
    await hrmsTables();
    const live = await employee("ana.personal@example.com");
    const gone = await employee("bea.personal@example.com");
    await client.query(`insert into hrms_account_requests (employee_id, status, work_email) values ($1, 'login_sent', 'Ana@BrenRaphaels.example'), ($2, 'cancelled', 'bea@brenraphaels.example'), ($2, 'declined', 'bea2@brenraphaels.example')`, [live, gone]);

    expect(await check("ana@brenraphaels.example")).toBe(true);
    expect(await check("bea@brenraphaels.example")).toBe(false);
    expect(await check("bea2@brenraphaels.example")).toBe(false);
  });

  test("does not count a work email once the Employee has left", async () => {
    await hrmsTables();
    const left = await employee("cy.personal@example.com", "Resigned");
    await client.query(`insert into hrms_account_requests (employee_id, status, work_email) values ($1, 'login_sent', 'cy@brenraphaels.example')`, [left]);

    expect(await check("cy@brenraphaels.example")).toBe(false);
  });

  test("is nobody until HRMS has created its tables", async () => {
    expect(await check("jude.nitram@example.com")).toBe(false);
  });
});

describe("the way to the Portal", () => {
  test("is the Portal's sign-in page, or nothing when the Portal is not configured", () => {
    vi.stubEnv("PORTAL_URL", "https://portal.example/");
    expect(portalLoginUrl()).toBe("https://portal.example/login");
    vi.stubEnv("PORTAL_URL", "");
    expect(portalLoginUrl()).toBeNull();
  });

  test("is explained in the message", () => {
    expect(currentEmployeeMessage).toContain("Portal");
  });
});
