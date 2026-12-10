import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { currentEmployeeMessage, isActivePortalUser, isCurrentEmployee, portalLoginUrl } from "../lib/careers/current-employee";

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
const check = (email: string, portal: (email: string) => Promise<boolean> = async () => false) => isCurrentEmployee(drizzle(client), email, portal);

beforeEach(() => { client = new PGlite(); });
afterEach(async () => { await client.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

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

describe("an active Portal user", () => {
  test("counts as working here, even with no HRMS Employee record, and the Portal is asked with the lower-cased email", async () => {
    await hrmsTables();
    const portal = vi.fn(async (email: string) => email === "jude.nitram08@gmail.com");

    expect(await check(" Jude.Nitram08@Gmail.com", portal)).toBe(true);
    expect(portal).toHaveBeenCalledWith("jude.nitram08@gmail.com");
    expect(await check("someone@example.com", portal)).toBe(false);
  });

  test("is asked of the Portal with the Ecommerce secret, and only a 200 with staff true counts", async () => {
    vi.stubEnv("PORTAL_URL", "https://portal.example");
    vi.stubEnv("PORTAL_ECOMMERCE_SECRET", "s3cret");
    const fetch = vi.fn(async () => Response.json({ staff: true }));
    vi.stubGlobal("fetch", fetch);

    expect(await isActivePortalUser("jude@example.com")).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://portal.example/api/integrations/staff-email");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ email: "jude@example.com" }) });
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("Ecommerce:s3cret").toString("base64")}`);

    fetch.mockResolvedValueOnce(Response.json({ staff: false }));
    expect(await isActivePortalUser("jude@example.com")).toBe(false);
    fetch.mockResolvedValueOnce(Response.json({ error: "temporarily_unavailable" }, { status: 503 }));
    expect(await isActivePortalUser("jude@example.com")).toBe(false);
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await isActivePortalUser("jude@example.com")).toBe(false);
  });

  test("is nobody when the Portal is not configured, without asking it", async () => {
    vi.stubEnv("PORTAL_URL", "");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect(await isActivePortalUser("jude@example.com")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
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
