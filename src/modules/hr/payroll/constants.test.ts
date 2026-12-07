import { describe, expect, it } from "vitest";
import { salaryTotal, splitSalary } from "./constants";

describe("splitSalary", () => {
  it("splits 40/30/20/10 into basic, housing, transport and utility", () => {
    expect(splitSalary(360000)).toEqual({
      basic: 144000,
      housing: 108000,
      transport: 72000,
      medical: 0,
      utility: 36000,
      other_allowance: 0,
    });
  });

  it("puts the rounding remainder on basic so the parts add up to the total", () => {
    for (const total of [100000.01, 123456.78, 333333.33, 0.07]) {
      const parts = splitSalary(total);
      expect(Math.round(salaryTotal(parts) * 100)).toBe(Math.round(total * 100));
    }
    expect(splitSalary(0.07)).toMatchObject({ basic: 0.04, housing: 0.02, transport: 0.01, utility: 0 });
  });

  it("gives all zeros for an empty or bad total", () => {
    expect(salaryTotal(splitSalary(0))).toBe(0);
    expect(salaryTotal(splitSalary(-5))).toBe(0);
    expect(salaryTotal(splitSalary(Number.NaN))).toBe(0);
  });
});
