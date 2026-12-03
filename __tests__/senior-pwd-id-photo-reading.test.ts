import { describe, expect, test } from "vitest";

import { findIdExpiry, findIdNumber, findIdType } from "../lib/senior-pwd/id-photo-reading";

describe("reading the ID number off a Senior/PWD ID photo", () => {
  test("takes the labelled number on a Senior Citizen ID", () => {
    expect(findIdNumber("REPUBLIC OF THE PHILIPPINES\nOFFICE FOR SENIOR CITIZENS AFFAIRS\nOSCA ID No.: 0458721\nDELA CRUZ, MARIA")).toBe("0458721");
  });

  test("takes the labelled number on a PWD ID and stops at the next column", () => {
    expect(findIdNumber("PWD ID NO. 13-7404-000-0001234    Type of Disability")).toBe("13-7404-000-0001234");
  });

  test("falls back to the national PWD number format", () => {
    expect(findIdNumber("JUAN DELA CRUZ\n13-7404-000-0001234\nVALID UNTIL 2028")).toBe("13-7404-000-0001234");
  });

  test("takes the number from the line under its label, and stops before the holder's name", () => {
    expect(findIdNumber("OSCA ID No.\n0458721\nDELA CRUZ, MARIA")).toBe("0458721");
    expect(findIdNumber("Control No: 0458721 DELA CRUZ JUAN SANTOS MANALO")).toBe("0458721");
  });

  test("does not take a word ending in 'id' as the label", () => {
    expect(findIdNumber("Valid No 1234 only")).toBeUndefined();
  });

  test("ignores text with no number and labels without digits", () => {
    expect(findIdNumber("SENIOR CITIZEN\nNAME: MARIA DELA CRUZ")).toBeUndefined();
    expect(findIdNumber("ID No.: NONE")).toBeUndefined();
  });
});

describe("reading the expiry date off a Senior/PWD ID photo", () => {
  test("takes the date after a valid-until or expiry label, in the forms the IDs print", () => {
    expect(findIdExpiry("NAME: MARIA\nVALID UNTIL: 15 March 2027")).toBe("2027-03-15");
    expect(findIdExpiry("Expiry Date 2027-03-15")).toBe("2027-03-15");
    expect(findIdExpiry("EXPIRES 15/03/2027")).toBe("2027-03-15");
  });

  test("takes month-first dates and a date on the line under the label", () => {
    expect(findIdExpiry("VALID UNTIL: March 15, 2027")).toBe("2027-03-15");
    expect(findIdExpiry("VALID UNTIL\nMar. 15, 2027")).toBe("2027-03-15");
  });

  test("is undefined when no date is printed, which is normal for IDs that never expire", () => {
    expect(findIdExpiry("OSCA ID No.: 0458721\nDELA CRUZ, MARIA")).toBeUndefined();
    expect(findIdExpiry("VALID UNTIL 2028")).toBeUndefined();
    expect(findIdExpiry("VALID UNTIL 31 Feb 2027")).toBeUndefined();
  });
});

describe("telling a Senior Citizen ID from a PWD ID", () => {
  test("reads the kind from the card's words", () => {
    expect(findIdType("OFFICE FOR SENIOR CITIZENS AFFAIRS\nOSCA ID No.: 0458721")).toBe("senior");
    expect(findIdType("PERSONS WITH DISABILITY AFFAIRS OFFICE\nPWD ID NO. 13-7404-000-0001234")).toBe("pwd");
    expect(findIdType("NAME: MARIA DELA CRUZ")).toBeUndefined();
  });
});
