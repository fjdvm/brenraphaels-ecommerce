import { describe, expect, it } from "vitest";

import { factCheck } from "@/lib/assistant/fact-check";

describe("the fact check compares peso amounts by value (every amount shows 2 decimals, 2026-12-09)", () => {
  const facts = { text: "Delivery is free for orders over ₱2,500.00. Your total is ₱353.00." };

  it("accepts an amount the model writes without its centavos", () => {
    expect(factCheck("Delivery is free over ₱2,500, and your total is ₱353.", facts)).toBeUndefined();
    expect(factCheck("Your total is ₱353.00.", facts)).toBeUndefined();
  });

  it("still refuses an amount that is not in the records", () => {
    expect(factCheck("Your total is ₱350.", facts)).toBe("not in the records: ₱350");
  });
});
