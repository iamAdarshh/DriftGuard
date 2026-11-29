import ELK, { type ElkNode } from "elkjs/lib/elk.bundled.js";
import { gname, groupMap } from "./format";
import type { Group, Module, Repo } from "./types";

export interface MapNode {
  id: string;
  kind: "group" | "module" | "ext";
  g: Group;
  m?: Module;
  lane: string;
  w: number;
  h: number;
}
export interface MapEdge {
  s: string;
  d: string;
  f: number;
  /** Drawn both ways: one two-headed red "fault" edge, the reverse count in `back`. */
  fault?: boolean;
  back?: number;
  /** Arrow into the lane's shared core: drawn faint so feature-to-feature arrows stay readable. */
  hub?: boolean;
}
export interface Model {
  nodes: MapNode[];
  edges: MapEdge[];
  hubIn: Record<string, number>;
  small: number;
}
export interface Layout {
  pos: Record<string, { x: number; y: number }>;
  lanes: { lane: string; x: number; y: number; w: number }[];
}

const elk = new ELK();
export const SMALL = 0.015; // groups under 1.5% of the lines go to the list, not the map

function hubsOf(r: Repo): Set<string> {
  const into: Record<string, number> = {};
  let total = 0;
  for (const [s, d, f] of r.groupEdges)
    if (s !== d) {
      into[d] = (into[d] ?? 0) + f;
      total += f;
    }
  return new Set(
    Object.entries(into)
      .filter(([, v]) => v / total > 0.2)
      .map(([k]) => k),
  );
}

/** A threshold that keeps roughly the 22 strongest group arrows on screen. */
export function defaultThreshold(r: Repo): number {
  const fs = r.groupEdges
    .filter(([s, d]) => s !== d)
    .map((e) => e[2])
    .sort((a, b) => b - a);
  return Math.max(1, fs[Math.min(fs.length - 1, 22)] ?? 1);
}

/** Box size: width grows with lines of code; height also fits a name that wraps (25px type, ~13.5px per char). */
function size(
  lines: number,
  max: number,
  base: [number, number],
  grow: [number, number],
  label = "",
): [number, number] {
  const k = Math.sqrt(lines / Math.max(max, 1));
  const w = Math.round(base[0] + grow[0] * k);
  // Room for the name (30px type, ~16px a character) and the one-line foot; lines and files moved to the hover card.
  const perLine = Math.max(8, Math.floor((w - 80) / 16));
  const nameLines = Math.max(1, Math.ceil(label.length / perLine));
  const h = Math.max(Math.round(base[1] + grow[1] * k), 24 + nameLines * 34 + 34);
  return [w, h];
}

function mergeTwoWay(edges: MapEdge[]): MapEdge[] {
  const out: MapEdge[] = [];
  for (const e of edges) {
    if (e.hub) {
      out.push(e);
      continue;
    }
    const back = edges.find((x) => !x.hub && x.s === e.d && x.d === e.s);
    if (!back) out.push(e);
    else if (e.f > back.f || (e.f === back.f && e.s < e.d)) out.push({ ...e, fault: true, back: back.f });
  }
  return out;
}

export interface GraphOpts {
  drill?: string | null;
  ego?: string[];
  threshold: number;
  hideHub: boolean;
}

export function buildGraph(r: Repo, o: GraphOpts): Model {
  const G = groupMap(r);
  const maxLines = Math.max(...r.groups.map((g) => g.lines));

  if (o.ego) {
    // Finding detail: the finding's groups and their strongest neighbours only.
    const set = new Set(o.ego);
    const es = r.groupEdges
      .filter(([s, d]) => s !== d && (set.has(s) || set.has(d)))
      .sort((a, b) => b[2] - a[2])
      .slice(0, o.ego.length > 3 ? 10 : 7);
    const ids = new Set([...o.ego, ...es.flatMap(([s, d]) => [s, d])]);
    const nodes: MapNode[] = [...ids]
      .filter((id) => G[id])
      .map((id) => {
        const [w, h] = size(G[id].lines, maxLines, [230, 92], [80, 20], gname(G[id]));
        return { id, kind: set.has(id) ? "group" : "ext", g: G[id], lane: "all", w, h };
      });
    return { nodes, edges: mergeTwoWay(es.map(([s, d, f]) => ({ s, d, f }))), hubIn: {}, small: 0 };
  }

  if (!o.drill) {
    const hubs = o.hideHub ? hubsOf(r) : new Set<string>();
    const total = r.groups.reduce((a, g) => a + g.lines, 0);
    const keep = new Set(r.groups.filter((g) => g.lines / total >= SMALL).map((g) => g.id));
    const nodes: MapNode[] = r.groups
      .filter((g) => keep.has(g.id))
      .map((g) => {
        const [w, h] = size(g.lines, maxLines, [270, 124], [130, 36], gname(g));
        return { id: g.id, kind: "group", g, lane: g.lane ?? "all", w, h };
      });
    const hubIn: Record<string, number> = {};
    const edges: MapEdge[] = [];
    for (const [s, d, f] of r.groupEdges) {
      if (s === d || !keep.has(s) || !keep.has(d)) continue;
      if (hubs.has(d) && G[s].lane === G[d].lane) {
        hubIn[d] = (hubIn[d] ?? 0) + f;
        edges.push({ s, d, f, hub: true });
      } else if (f >= o.threshold) edges.push({ s, d, f });
    }
    return { nodes, edges: mergeTwoWay(edges), hubIn, small: r.groups.length - keep.size };
  }

  // Drill-down: the group's modules, plus neighbouring groups as dashed boxes.
  const g = G[o.drill];
  const mods = new Set(g.modules.map((m) => m.id));
  const modGroup: Record<string, string> = {};
  for (const x of r.groups) for (const m of x.modules) modGroup[m.id] = x.id;
  const maxMod = Math.max(...g.modules.map((m) => m.lines), 1);
  const nodes: MapNode[] = g.modules.map((m) => {
    const [w, h] = size(m.lines, maxMod, [240, 88], [120, 30], m.name);
    return { id: m.id, kind: "module", g, m, lane: "all", w, h };
  });
  const t = Math.max(1, Math.round(o.threshold / 4));
  const edges: MapEdge[] = [];
  const agg: Record<string, number> = {};
  for (const [s, d, f] of r.moduleEdges) {
    const si = mods.has(s);
    const di = mods.has(d);
    if (si && di) {
      if (f >= t) edges.push({ s, d, f });
    } else if (si && modGroup[d]) agg[`${s}|${modGroup[d]}`] = (agg[`${s}|${modGroup[d]}`] ?? 0) + f;
    else if (di && modGroup[s]) agg[`${modGroup[s]}|${d}`] = (agg[`${modGroup[s]}|${d}`] ?? 0) + f;
  }
  const ext = new Set<string>();
  for (const [k, f] of Object.entries(agg)) {
    if (f < t * 3) continue;
    const [s, d] = k.split("|");
    edges.push({ s, d, f });
    ext.add(mods.has(s) ? d : s);
  }
  for (const id of ext) nodes.push({ id, kind: "ext", g: G[id], lane: "all", w: 230, h: 64 });
  return { nodes, edges: mergeTwoWay(edges), hubIn: {}, small: 0 };
}

/** Lanes (client / server) stack vertically; inside a lane, dependencies flow left to right into core. */
export async function layout(model: Model): Promise<Layout> {
  const laneNames = [...new Set(model.nodes.map((n) => n.lane))].sort((a, b) =>
    a === "all" ? 1 : b === "all" ? -1 : a.localeCompare(b),
  );
  const pos: Layout["pos"] = {};
  const lanes: Layout["lanes"] = [];
  let y0 = 0;
  for (const lane of laneNames) {
    const ns = model.nodes.filter((n) => n.lane === lane);
    const ids = new Set(ns.map((n) => n.id));
    const graph: ElkNode = {
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "RIGHT",
        "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.spacing.nodeNodeBetweenLayers": "90",
        "elk.spacing.nodeNode": "36",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.separateConnectedComponents": "true",
        "elk.spacing.componentComponent": "40",
        "elk.aspectRatio": "2.2",
      },
      children: ns.map((n) => ({ id: n.id, width: n.w, height: n.h })),
      edges: model.edges
        .filter((e) => ids.has(e.s) && ids.has(e.d))
        .map((e, i) => ({ id: `e${i}`, sources: [e.s], targets: [e.d] })),
    };
    const res = await elk.layout(graph);
    const top = laneNames.length > 1 ? 52 : 0;
    for (const c of res.children ?? []) pos[c.id] = { x: c.x ?? 0, y: (c.y ?? 0) + y0 + top };
    if (laneNames.length > 1) lanes.push({ lane, x: 0, y: y0, w: res.width ?? 0 });
    y0 += (res.height ?? 0) + top + 70;
  }
  return { pos, lanes };
}
