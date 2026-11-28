import type { Core } from "cytoscape";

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
