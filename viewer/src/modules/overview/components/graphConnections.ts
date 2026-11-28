import type { Core } from "cytoscape";
import type { Analysis, Finding, Node } from "../../../types/analysis";

/** Only color dependency edges actually supported by the selected cycle. */
export function issueEdgeIds(
  analysis: Analysis,
  finding: Finding | null,
  level: Node["level"],
): Set<string> {
  if (!finding || finding.type !== "dependency_cycle") return new Set();
  const members = new Set(finding.nodes);
  const byId = new Map(analysis.nodes.map((node) => [node.id, node]));
  const ancestor = (id: string): string | undefined => {
    let node = byId.get(id);
    while (node && node.level !== level)
      node = node.parent ? byId.get(node.parent) : undefined;
    return node?.id;
  };
  const pairs = new Set(
    analysis.edges
      .filter(
        (edge) =>
          edge.level === finding.level &&
          members.has(edge.src) &&
          members.has(edge.dst),
      )
      .map((edge) => JSON.stringify([ancestor(edge.src), ancestor(edge.dst)])),
  );
  return new Set(
    analysis.edges
      .filter(
        (edge) =>
          edge.level === level &&
          pairs.has(JSON.stringify([edge.src, edge.dst])),
      )
      .map((edge) => edge.id),
  );
}

export function highlightIssue(cy: Core, ids: ReadonlySet<string>): void {
  cy.elements().removeClass("issue-highlighted issue-node");
  const edges = cy.edges().filter((edge) => ids.has(edge.id()));
  edges.addClass("issue-highlighted");
  edges.connectedNodes().addClass("issue-node");
}

/** Logarithmic scale over all connections, including ones hidden by the display cap. */
export function connectionStrength(weight: number, weights: number[]): number {
  if (!weights.length) return 0;
  const low = Math.log1p(Math.max(0, Math.min(...weights)));
  const high = Math.log1p(Math.max(0, Math.max(...weights)));
  if (low === high) return 1;
  return Math.max(
    0,
    Math.min(1, (Math.log1p(Math.max(0, weight)) - low) / (high - low)),
  );
}

/** One hop only: outgoing arrows, their endpoints, and the selected element. */
export function highlightConnections(
  cy: Core,
  selectedId: string | null,
): number {
  const all = cy.elements();
  all.removeClass("connection-dimmed connection-focused connection-selected");
  if (!selectedId) return 0;
  const selected = cy.getElementById(selectedId);
  if (selected.empty()) return 0;
  const source = selected.nodes().union(selected.edges().targets());
  const outgoing = source.outgoers("edge");
  const visible = outgoing
    .union(outgoing.connectedNodes())
    .union(source)
    .union(selected);
  visible.merge(selected.edges().sources());
  all.difference(visible).addClass("connection-dimmed");
  visible.addClass("connection-focused");
  selected.addClass("connection-selected");
  return outgoing.length;
}
