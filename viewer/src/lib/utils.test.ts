import { describe, expect, it } from "vitest";
import { formatLines, formatPercent } from "./utils";

describe("formatLines", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1234, "1.2k"],
    [548903, "549k"],
    [1966381, "1.97M"],
  ])("%i -> %s", (n, expected) => expect(formatLines(n)).toBe(expected));
});

describe("formatPercent", () => {
  it("rounds to one decimal", () => expect(formatPercent(0.99844)).toBe("99.8%"));
  it("shows n/a when nothing internal was referenced", () => expect(formatPercent(null)).toBe("n/a"));
});
