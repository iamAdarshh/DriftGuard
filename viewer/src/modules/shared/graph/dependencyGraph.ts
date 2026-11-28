import type { ElementDefinition } from "cytoscape";
import type { Analysis, Node } from "../../../types/analysis";
import { connectionStrength } from "../../overview/components/graphConnections";

export const MAX_VISIBLE_EDGES = 28;
const BRIGHT_EDGES_PER_NODE = 2;
/** The original two-tier scheme emphasised the 8 strongest connections. */
export const EMPHASIZED_EDGES = 8;
/** Gray edges stop at light gray, leaving a visible jump to the white tier. */
export const GRAY_INTENSITY_CEILING = 0.3;

/** Incoming and outgoing edges share a budget; ties use IDs, never reference counts. */
function brightConnections(connections: Analysis["edges"]): Set<string> {
  const strongest = new Map<string, Set<string>>();
  const ordered = [...connections].sort(
    (a, b) => b.source_files - a.source_files || a.id.localeCompare(b.id),
  );
  for (const edge of ordered) {
    for (const node of [edge.src, edge.dst]) {
      const incident = strongest.get(node) ?? new Set<string>();
      if (incident.size < BRIGHT_EDGES_PER_NODE) incident.add(edge.id);
      strongest.set(node, incident);
    }
  }
  // Requiring both endpoints prevents a hub from acquiring many white edges
  // just because each neighboring leaf considers its own link strongest.
  return new Set(ordered.filter((edge) =>
    strongest.get(edge.src)?.has(edge.id) && strongest.get(edge.dst)?.has(edge.id),
  ).map((edge) => edge.id));
}

/** All edges affect coupling layout, including those below the overview's display cap. */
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
  let low = Infinity;
  let high = -Infinity;
  for (const edge of connections) { low = Math.min(low, edge.source_files); high = Math.max(high, edge.source_files); }
  const weights = connections.length ? [low, high] : [];
  const bright = brightConnections(connections);
  // Minimum white-tier strength: the old top-8 cut, ties included.
  const minBright = connections.length
    ? connectionStrength(connections[Math.min(EMPHASIZED_EDGES, connections.length) - 1].source_files, weights)
    : Infinity;
  for (const [index, edge] of connections.entries()) {
    const strength = connectionStrength(edge.source_files, weights);
    elements.push({
      data: {
        id: edge.id, source: edge.src, target: edge.dst,
        source_files: edge.source_files, references: edge.references,
        strength,
        // Two tiers: white for strong links that are also among each endpoint's
        // two strongest; dark → light gray otherwise.
        intensity: bright.has(edge.id) && strength >= minBright ? 1 : Math.round(strength * GRAY_INTENSITY_CEILING * 1e6) / 1e6,
      },
      classes: index < limit ? "" : "connection-hidden",
    });
  }
  return { elements, nodes, connections, level };
}
