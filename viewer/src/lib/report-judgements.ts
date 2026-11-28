import { judgementCitations, type Citation } from "./citations";
import { findingUrl } from "./findings";
import type { Analysis } from "../types/analysis";

export type Answer =
  | { state: "idle" | "pending" | "unavailable" | "exhausted" | "error" }
  | { state: "ready"; answer: string; citations: Citation[] };

export function judgementRows(analysis: Analysis, answers?: Answer[]) {
  const { repo, snapshot } = analysis.meta;
  const byId = new Map(
    analysis.findings.map((finding) => [finding.id, finding]),
  );
  return analysis.ranking.slice(0, 5).flatMap((id, index) => {
    const finding = byId.get(id);
    if (!finding) return [];
    const live = answers?.[index];
    const savedCitations = judgementCitations(finding);
    return [
      {
        id,
        path:
          findingUrl(repo, id) +
          (snapshot === "pre_ai" ? "?snapshot=pre_ai" : ""),
        title: finding.title,
        text:
          live?.state === "ready"
            ? live.answer
            : finding.judgement?.interpretation,
        citations:
          live?.state === "ready"
            ? live.citations
            : savedCitations.length
              ? savedCitations
              : finding.evidence.slice(0, 1),
        failed:
          live?.state === "error" ||
          live?.state === "exhausted" ||
          live?.state === "unavailable",
      },
    ];
  });
}
