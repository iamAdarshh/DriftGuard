import type {
  Analysis,
  Finding,
  Node,
  ReferenceTable,
} from "../types/analysis.ts";

/** Compact transport index: preserve only references cited by cycle findings. */
export function cycleEvidenceIndex(
  analysis: Analysis,
  references: ReferenceTable,
): ReferenceTable {
  const witnesses = new Set(
    analysis.findings
      .filter((finding) => finding.type === "dependency_cycle")
      .flatMap((finding) => finding.reference_ids ?? []),
  );
  const edge_references: ReferenceTable["edge_references"] = {};
  for (const [edge, ids] of Object.entries(references.edge_references)) {
    const cited = ids.filter((id) => witnesses.has(id));
    if (cited.length) edge_references[edge] = cited;
  }
  return {
    repo: references.repo,
    sha: references.sha,
    references: [],
    edge_references,
  };
}

/** A finding names the whole SCC; only its cited references identify the witness loop. */
export function issueEdgeIds(
  analysis: Analysis,
  finding: Finding | null,
  level: Node["level"],
  references: ReferenceTable | null = null,
): Set<string> {
  if (
    !finding ||
    finding.type !== "dependency_cycle" ||
    !references ||
    references.repo !== analysis.meta.repo ||
    references.sha !== analysis.meta.sha
  )
    return new Set();
  const witnesses = new Set(finding.reference_ids ?? []);
  if (!witnesses.size) return new Set();
  return new Set(
    analysis.edges
      .filter(
        (edge) =>
          edge.level === level &&
          references.edge_references[edge.id]?.some((id) => witnesses.has(id)),
      )
      .map((edge) => edge.id),
  );
}
