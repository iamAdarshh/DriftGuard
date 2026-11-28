import { describe, expect, it } from "vitest";
import { factName, factText, findingUrl, TACTICS } from "./findings";

describe("finding wording", () => {
  it("names facts in plain words", () => expect(factName("incoming_references")).toBe("incoming references"));
  it("adds the percentile as a top share", () => {
    expect(factText({ name: "x", value: 17, unit: "references", percentile: 0.98 })).toBe("17 references (top 2%)");
    expect(factText({ name: "x", value: 1234, unit: "lines" })).toBe("1,234 lines");
    expect(factText({ name: "x", value: 3, unit: "commits", percentile: 1 })).toBe("3 commits (top 1%)");
  });
  it("hides percentiles that say nothing and words known facts plainly", () => {
    expect(factText({ name: "outside_modules", value: 1, unit: "modules", percentile: 0.08 })).toBe(
      "1 other module depends on the cycle",
    );
    expect(factText({ name: "module_count", value: 33, unit: "modules" })).toBe("33 modules in the cycle");
    expect(factText({ name: "file_churn", value: 2173, unit: "lines changed", percentile: 0.99 })).toBe(
      "2,173 lines changed in 12 months (top 1%)",
    );
    expect(factText({ name: "in_maintainer_baseline", value: 1, unit: "file" })).toBe(
      "Listed in the maintainers' own baseline",
    );
  });
  it("encodes ids with colons and plus signs", () =>
    expect(findingUrl("artemis", "cycle:module:a+module:b")).toBe("/artemis/findings/cycle%3Amodule%3Aa%2Bmodule%3Ab"));
  it("names every tactic from PLAN §4.3", () => expect(TACTICS.restrict_dependencies).toBe("Restrict dependencies"));
});
