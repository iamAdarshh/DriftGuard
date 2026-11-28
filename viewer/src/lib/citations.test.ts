import { describe, expect, it } from "vitest";
import { citationLabel, judgementCitations } from "./citations";

describe("judgement citations", () => {
  it("keeps the bounded excerpt and skips locations outside saved evidence", () => {
    const finding = {
      evidence: [{ file: "src/Payment.java", start_line: 120, end_line: 188 }],
      judgement: {
        evidence_ids: [
          "span:src/Payment.java:120-135",
          "span:src/Payment.java:120-135",
          "span:src/Missing.java:1-2",
          "span:src/Payment.java:1-2",
        ],
      },
    };
    expect(judgementCitations(finding).map(citationLabel)).toEqual([
      "src/Payment.java, lines 120–135",
    ]);
  });
});
