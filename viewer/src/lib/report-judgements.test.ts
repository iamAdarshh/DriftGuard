import { expect, it } from "vitest";
import sample from "../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import type { Analysis } from "../types/analysis";
import { judgementRows } from "./report-judgements";

it("keeps ranking order and uses live text with its own exact citation", () => {
  const analysis = sample as unknown as Analysis;
  const original = analysis.findings[0];
  const findings = Array.from({ length: 6 }, (_, index) => ({
    ...original,
    id: `finding-${index + 1}`,
  }));
  const reordered: Analysis = {
    ...analysis,
    findings,
    ranking: [
      findings[5].id,
      findings[3].id,
      findings[2].id,
      findings[0].id,
      findings[1].id,
    ],
  };
  const excerpt = original.evidence.at(-1)!;
  const rows = judgementRows(reordered, [
    { state: "ready", answer: "Generated judgement.", citations: [excerpt] },
    { state: "exhausted" },
  ]);
  expect(rows.map(({ id }) => id)).toEqual(reordered.ranking.slice(0, 5));
  expect(rows[0]).toMatchObject({
    text: "Generated judgement.",
    citations: [excerpt],
    failed: false,
  });
  expect(rows[1]).toMatchObject({
    citations: [original.evidence[0]],
    failed: true,
  });
});
