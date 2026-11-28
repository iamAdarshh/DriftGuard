import type { ElementDefinition } from "cytoscape";
import type { Analysis, Node } from "../../../types/analysis";

export const MAX_VISIBLE_EDGES = 28;
/** Two-level scheme: the strongest connections by source files are emphasised. */
export const EMPHASIZED_EDGES = 8;

/** Edges below the display cap are emitted hidden; the layout ignores them (see runDependencyLayout). */
export function dependencyGraph(
  analysis: Analysis,
  level: Node["level"],
  limit = MAX_VISIBLE_EDGES,
) {
  const nodes = analysis.nodes.filter((node) => node.level === level);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const connections = analysis.edges
    .filter((edge) => edge.level === level && nodeIds.has(edge.src) && nodeIds.has(edge.dst))
    .sort((a, b) => b.source_files - a.source_files || b.references - a.references || a.id.localeCompare(b.id));
  const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
  const elements: ElementDefinition[] = nodes.map((node, index) => ({
    data: { id: node.id, label: `${node.name}\n${node.metrics.files.toLocaleString()} files` },
    position: node.position ?? { x: (index % columns) * 240, y: Math.floor(index / columns) * 120 },
    classes: "directory",
  }));
  for (const [index, edge] of connections.entries()) {
    elements.push({
      data: {
        id: edge.id, source: edge.src, target: edge.dst,
        source_files: edge.source_files, references: edge.references,
      },
      classes: [index < EMPHASIZED_EDGES ? "strong" : "", index < limit ? "" : "connection-hidden"].filter(Boolean).join(" "),
    });
  }
  return { elements, nodes, connections, level };
}
