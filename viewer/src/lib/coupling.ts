import cytoscape from "cytoscape";
import fcose from "cytoscape-fcose";
import type { Analysis, Edge, Finding, Node } from "../types/analysis";
import { BOX_H, BOX_W, placeBoxes } from "./map";

cytoscape.use(fcose);

/** Keep one scale across filtering, node selection and issue selection. */
export function couplingStrength(weight: number, weights: number[]): number {
  if (!weights.length) return 0;
  const values = weights.map((w) => Math.log1p(Math.max(0, w)));
  const low = Math.min(...values);
  const high = Math.max(...values);
  return high === low
    ? 1
    : Math.max(
        0,
        Math.min(1, (Math.log1p(Math.max(0, weight)) - low) / (high - low)),
      );
}

export function edgeAppearance(strength: number, issue: boolean) {
  const value = Math.max(0, Math.min(1, strength));
  return {
    width: 1.25 + 4.75 * value,
    color: issue
      ? "var(--color-erosion)"
      : `color-mix(in srgb, var(--color-edge), var(--color-edge-strong) ${Math.round(value * 100)}%)`,
  };
}

/** Refine the analyzer's positions; SVG keeps keyboard controls and diff marks. */
export function coupledLayout(nodes: Node[], edges: Edge[]) {
  const sorted = [...nodes].sort((a, b) => a.id.localeCompare(b.id));
  const initial = placeBoxes(
    sorted.map((n, i) => ({
      id: n.id,
      position: n.position ?? { x: (i % 6) * 240, y: Math.floor(i / 6) * 120 },
    })),
  );
  if (sorted.length < 2) return initial;
  const ids = new Set(sorted.map((n) => n.id));
  const directed = edges
    .filter((e) => e.src !== e.dst && ids.has(e.src) && ids.has(e.dst))
    .sort((a, b) => a.id.localeCompare(b.id));
  // fCoSE uses one spring per node pair. Sum reciprocal dependencies so neither
  // direction is silently discarded, while SVG still displays both arrows.
  const paired = new Map<
    string,
    { id: string; src: string; dst: string; source_files: number }
  >();
  for (const edge of directed) {
    const [src, dst] = [edge.src, edge.dst].sort();
    const id = `layout:${JSON.stringify([src, dst])}`;
    const previous = paired.get(id);
    paired.set(id, {
      id,
      src,
      dst,
      source_files: edge.source_files + (previous?.source_files ?? 0),
    });
  }
  const links = [...paired.values()].sort((a, b) => a.id.localeCompare(b.id));
  const weights = links.map((e) => e.source_files);
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    elements: [
      ...initial.boxes.map((n) => ({
        data: { id: n.id },
        position: { x: n.x + BOX_W / 2, y: n.y + BOX_H / 2 },
      })),
      ...links.map((e) => ({
        data: {
          id: e.id,
          source: e.src,
          target: e.dst,
          strength: couplingStrength(e.source_files, weights),
        },
      })),
    ],
    style: [{ selector: "node", style: { width: BOX_W, height: BOX_H } }],
    layout: { name: "preset" },
  });
  try {
    const options: fcose.FcoseLayoutOptions = {
      name: "fcose",
      quality: "proof",
      randomize: false,
      animate: false,
      fit: false,
      packComponents: false,
      nodeRepulsion: () => 9000,
      idealEdgeLength: (edge: cytoscape.EdgeSingular) =>
        70 + 150 * (1 - Number(edge.data("strength"))),
      numIter: 2500,
    };
    cy.layout(options).run();
    const positions = sorted.map((n) => ({
      id: n.id,
      ...cy.getElementById(n.id).position(),
    }));
    const left = Math.min(...positions.map((p) => p.x));
    const top = Math.min(...positions.map((p) => p.y));
    const boxes = positions.map((p) => ({
      id: p.id,
      x: Math.round(p.x - left) + 164,
      y: Math.round(p.y - top) + 24,
    }));
    return {
      boxes,
      width: Math.max(...boxes.map((p) => p.x)) + BOX_W + 164,
      height: Math.max(...boxes.map((p) => p.y)) + BOX_H + 24,
    };
  } finally {
    cy.destroy();
  }
}

/** Project actual cycle edges to the displayed level; do not mark unrelated arrows. */
export function findingEdgeIds(
  analysis: Analysis,
  finding: Finding | null,
  level: Node["level"],
): Set<string> {
  if (!finding || finding.type !== "dependency_cycle") return new Set();
  const members = new Set(finding.nodes);
  const byId = new Map(analysis.nodes.map((n) => [n.id, n]));
  const ancestor = (id: string): string | undefined => {
    let node = byId.get(id);
    while (node && node.level !== level)
      node = node.parent ? byId.get(node.parent) : undefined;
    return node?.id;
  };
  const pairs = new Set(
    analysis.edges
      .filter(
        (e) =>
          e.level === finding.level && members.has(e.src) && members.has(e.dst),
      )
      .map((e) => JSON.stringify([ancestor(e.src), ancestor(e.dst)])),
  );
  return new Set(
    analysis.edges
      .filter(
        (e) => e.level === level && pairs.has(JSON.stringify([e.src, e.dst])),
      )
      .map((e) => e.id),
  );
}
