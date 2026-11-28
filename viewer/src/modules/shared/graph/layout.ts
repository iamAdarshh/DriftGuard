import cytoscape, { type Core } from "cytoscape";
import fcose from "cytoscape-fcose";

cytoscape.use(fcose);

/** Minimum empty space kept between any two node boxes (labels included). */
export const NODE_GAP = { x: 28, y: 22 };

/** Stable starting positions and no animation; coupling pulls strong dependencies closer. */
export const dependencyLayout: fcose.FcoseLayoutOptions = {
  name: "fcose",
  quality: "proof",
  randomize: false,
  animate: false,
  fit: false,
  packComponents: false,
  nodeDimensionsIncludeLabels: true,
  nodeRepulsion: () => 9000,
  idealEdgeLength: (edge: cytoscape.EdgeSingular) => {
    const weight = Number(edge.data("source_files")) || 1;
    return Math.max(100, 180 / Math.sqrt(weight));
  },
  // Slightly stronger pull towards the centre keeps separate clusters closer;
  // the overlap pass below restores spacing inside dense clusters.
  gravity: 0.4,
  numIter: 2500,
};

/**
 * Clusters only by the edges that are drawn: hidden edges (below the display
 * cap) are left out, so they cannot pull nodes into or away from a cluster.
 * Nodes are always included, even when none of their edges are visible.
 */
export function runDependencyLayout(cy: Core): void {
  cy.elements().not("edge.connection-hidden").layout(dependencyLayout).run();
}

export interface Box { id: string; x: number; y: number; w: number; h: number }

/**
 * Deterministically pushes overlapping boxes apart along the axis of least
 * penetration until every pair keeps at least `gap` between them.
 * Mutates and returns `boxes`; order of processing is by id.
 */
export function separateBoxes(boxes: Box[], gap = NODE_GAP, maxPasses = 200): Box[] {
  const ordered = [...boxes].sort((a, b) => a.id.localeCompare(b.id));
  for (let pass = 0; pass < maxPasses; pass++) {
    let moved = false;
    for (let i = 0; i < ordered.length; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const a = ordered[i];
        const b = ordered[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = (a.w + b.w) / 2 + gap.x - Math.abs(dx);
        const overlapY = (a.h + b.h) / 2 + gap.y - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        // Coincident centres: break the tie by id order so the result is stable.
        if (overlapX / (a.w + b.w) < overlapY / (a.h + b.h)) {
          const shift = overlapX / 2 + 0.01;
          const sign = dx === 0 ? 1 : Math.sign(dx);
          a.x -= sign * shift;
          b.x += sign * shift;
        } else {
          const shift = overlapY / 2 + 0.01;
          const sign = dy === 0 ? 1 : Math.sign(dy);
          a.y -= sign * shift;
          b.y += sign * shift;
        }
      }
    }
    if (!moved) break;
  }
  for (const box of ordered) {
    box.x = Math.round(box.x * 1e6) / 1e6;
    box.y = Math.round(box.y * 1e6) / 1e6;
  }
  return boxes;
}

/** Removes any remaining node overlap after the force layout has run. */
export function removeOverlaps(cy: Core): void {
  const boxes = cy.nodes().map((node) => {
    const box = node.boundingBox({ includeLabels: true, includeOverlays: false });
    return { id: node.id(), x: node.position("x"), y: node.position("y"), w: box.w, h: box.h };
  });
  separateBoxes(boxes);
  cy.batch(() => {
    for (const box of boxes) cy.getElementById(box.id).position({ x: box.x, y: box.y });
  });
}
