import { describe, expect, it } from "vitest";
import { validCounterRent } from "@/lib/tenantCounterRent";

describe("tenant counteroffer annual rent", () => {
  it.each(["0.01", "82000", "82000.5", "82000.50", "9999999999.99"])("allows AED %s", (amount) => {
    expect(validCounterRent(amount)).toBe(true);
  });

  it.each(["", "0", "0.00", "-1", "82000.555", "10000000000", "2e5", "Infinity"])("rejects %s before saving", (amount) => {
    expect(validCounterRent(amount)).toBe(false);
  });
});
