import { describe, expect, it } from "vitest";
import { factName, factText, findingUrl, TACTICS } from "./findings";

describe("finding wording", () => {
  it("names facts in plain words", () => expect(factName("incoming_references")).toBe("incoming references"));
  it("adds the percentile as a top share", () => {
    expect(factText({ name: "x", value: 17, unit: "references", percentile: 0.98 })).toBe("17 references (top 2%)");
    expect(factText({ name: "x", value: 1234, unit: "lines" })).toBe("1,234 lines");
    expect(factText({ name: "x", value: 3, unit: "commits", percentile: 1 })).toBe("3 commits (top 1%)");
  });
  it("encodes ids with colons and plus signs", () =>
    expect(findingUrl("artemis", "cycle:module:a+module:b")).toBe("/artemis/findings/cycle%3Amodule%3Aa%2Bmodule%3Ab"));
  it("names every tactic from PLAN §4.3", () => expect(TACTICS.restrict_dependencies).toBe("Restrict dependencies"));
});
