/**
 * Drift on the group/module map, from the analyzer's drift file. Aggregate
 * arrows at the requested level and place events on their containing nodes.
 */
import type { Core } from "cytoscape";
import type { Analysis } from "../types/analysis";
import type { DriftFile } from "./drift-file";

export type EdgeMark = "added" | "erosion";
export type GroupMark = "erosion" | "healthy" | "mixed";
export type MapDiff = {
  edges: Map<string, EdgeMark>;
  groups: Map<string, GroupMark>;
};

export const DRIFT_LABELS: Record<GroupMark, string> = {
  erosion: "! Erosion", healthy: "✓ Improved", mixed: "± Mixed",
};

/** Presentation only: apply analyzer-derived marks without moving or reweighting anything. */
export function highlightDrift(cy: Core, diff: MapDiff | null): void {
  cy.elements().removeClass("drift-added drift-erosion drift-healthy drift-mixed drift-node");
  if (!diff) return;
  for (const [id, mark] of diff.edges) {
    const edge = cy.getElementById(id).edges();
    edge.data("drift_label", mark === "erosion" ? "New · cycle" : "New");
    edge.addClass("drift-added");
  }
  for (const [id, mark] of diff.groups) {
    const node = cy.getElementById(id).nodes();
    node.data("drift_label", `${node.data("label")}\n${DRIFT_LABELS[mark]}`);
    node.addClass(`drift-node drift-${mark}`);
  }
}

export type GroupChange = {
  group: string;
  name: string;
  erosions: number;
  improvements: number;
  /** new module arrows from this group to other groups */
  newArrows: number;
  newArrowsInCycles: number;
};

export function driftOnMap(
  file: DriftFile,
  head: Analysis,
  targetLevel: "group" | "module" = "group",
): { diff: MapDiff; rows: GroupChange[] } {
  const parent = new Map(head.nodes.map((n) => [n.id, n.parent]));
  const level = new Map(head.nodes.map((n) => [n.id, n.level]));
  const groupOf = (id: string): string | null => {
    let current: string | null | undefined = id;
    while (current && level.get(current) !== targetLevel)
      current = parent.get(current);
    return current ?? null;
  };

  const rows = new Map<string, GroupChange>();
  const row = (g: string) => {
    let r = rows.get(g);
    if (!r) {
      r = {
        group: g,
        name: head.nodes.find((n) => n.id === g)?.name ?? g,
        erosions: 0,
        improvements: 0,
        newArrows: 0,
        newArrowsInCycles: 0,
      };
      rows.set(g, r);
    }
    return r;
  };

  // A group arrow is new only when none of the module arrows behind it existed
  // at pre_ai; a new module arrow inside an old group arrow is not drawn as new.
  const total = new Map<string, number>();
  for (const e of head.edges) {
    if (e.level !== "module") continue;
    const gs = groupOf(e.src);
    const gd = groupOf(e.dst);
    if (gs && gd && gs !== gd) {
      const id = `${gs}->${gd}`;
      total.set(id, (total.get(id) ?? 0) + 1);
    }
  }
  const added = new Map<string, { count: number; erosion: boolean }>();
  for (const a of file.arrows) {
    if (a.kind !== "added") continue;
    const gs = groupOf(a.src);
    const gd = groupOf(a.dst);
    if (!gs || !gd || gs === gd) continue;
    const id = `${gs}->${gd}`;
    const erosion = a.classification === "erosion";
    const prev = added.get(id) ?? { count: 0, erosion: false };
    added.set(id, { count: prev.count + 1, erosion: prev.erosion || erosion });
    const r = row(gs);
    r.newArrows += 1;
    if (erosion) r.newArrowsInCycles += 1;
  }
  const edges = new Map<string, EdgeMark>();
  for (const [id, a] of added)
    if (a.count === total.get(id))
      edges.set(id, a.erosion ? "erosion" : "added");

  for (const e of file.events) {
    if (e.classification === "neutral") continue;
    const groups = new Set(
      e.nodes.map(groupOf).filter((g): g is string => g !== null),
    );
    for (const g of groups) {
      const r = row(g);
      if (e.classification === "erosion") r.erosions += 1;
      else r.improvements += 1;
    }
  }

  const groups = new Map<string, GroupMark>();
  for (const r of rows.values()) {
    if (r.erosions === 0 && r.improvements === 0) continue;
    groups.set(
      r.group,
      r.improvements === 0 ? "erosion" : r.erosions === 0 ? "healthy" : "mixed",
    );
  }
  return {
    diff: { edges, groups },
    rows: [...rows.values()].sort(
      (a, b) =>
        b.erosions + b.newArrowsInCycles - (a.erosions + a.newArrowsInCycles) ||
        a.name.localeCompare(b.name),
    ),
  };
}
