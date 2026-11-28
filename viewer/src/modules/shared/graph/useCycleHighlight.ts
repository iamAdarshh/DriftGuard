import { useMemo } from "react";
import { useSearchParams } from "react-router";
import type { Analysis, Node } from "../../../types/analysis";
import { useCycleReferences } from "../../../lib/data";
import { issueEdgeIds } from "../../../lib/cycleHighlight";

export function useCycleHighlight(analysis: Analysis | null, level: Node["level"]) {
  const [params] = useSearchParams();
  const selectedIssue = analysis?.findings.find((finding) => finding.id === params.get("issue")) ?? null;
  const evidence = useCycleReferences(
    analysis?.meta.repo ?? "",
    selectedIssue?.type === "dependency_cycle" ? analysis!.meta.sha : null,
  );
  const issueEdges = useMemo(() => analysis
    ? issueEdgeIds(analysis, selectedIssue, level, evidence.status === "ready" ? evidence.data : null)
    : new Set<string>(), [analysis, selectedIssue, level, evidence]);
  return { selectedIssue, evidence, issueEdges };
}
