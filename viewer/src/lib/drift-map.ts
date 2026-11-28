/**
 * Drift on the group-level map (DESIGN.md §2.5 "map in diff mode"), from the
 * analyzer's drift file: module arrows rolled up to group arrows, and each
 * classified event placed on the group that holds its module or class.
 */
import type { EdgeMark, GroupMark, MapDiff } from "../components/ModuleMap";
import type { Analysis } from "../types/analysis";
import type { DriftFile } from "./drift-file";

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
): { diff: MapDiff; rows: GroupChange[] } {
  const parent = new Map(head.nodes.map((n) => [n.id, n.parent]));
  const level = new Map(head.nodes.map((n) => [n.id, n.level]));
  const groupOf = (id: string): string | null => {
    let current: string | null | undefined = id;
    while (current && level.get(current) !== "group")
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
