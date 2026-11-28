/** Lookups over one analysis: built once per loaded file and shared by every view. */
import type { Analysis, Edge, Node } from "../types/analysis";

export type GraphIndex = {
  byId: Map<string, Node>;
  children: Map<string, Node[]>;
  out: Map<string, Edge[]>;
  in: Map<string, Edge[]>;
};

const cache = new WeakMap<Analysis, GraphIndex>();
const byName = (a: Node, b: Node) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function graphIndex(analysis: Analysis): GraphIndex {
  const hit = cache.get(analysis);
  if (hit) return hit;
  const byId = new Map(analysis.nodes.map((n) => [n.id, n]));
  const children = new Map<string, Node[]>();
  for (const n of analysis.nodes) {
    if (n.parent === null) continue;
    const list = children.get(n.parent);
    if (list) list.push(n);
    else children.set(n.parent, [n]);
  }
  for (const list of children.values()) list.sort(byName);
  const out = new Map<string, Edge[]>();
  const inc = new Map<string, Edge[]>();
  for (const e of analysis.edges) {
    (out.get(e.src) ?? out.set(e.src, []).get(e.src)!).push(e);
    (inc.get(e.dst) ?? inc.set(e.dst, []).get(e.dst)!).push(e);
  }
  const index = { byId, children, out, in: inc };
  cache.set(analysis, index);
  return index;
}

/** Ancestors from the top (group) down to the node's parent. */
export function ancestors(index: GraphIndex, node: Node): Node[] {
  const chain: Node[] = [];
  let parent = node.parent;
  while (parent !== null) {
    const p = index.byId.get(parent);
    if (!p) break;
    chain.unshift(p);
    parent = p.parent;
  }
  return chain;
}

/**
 * Nodes that depend on `id`, directly or through others, at the same level
 * ("blast radius": what a change here can reach). Sorted by name.
 */
export function dependents(index: GraphIndex, id: string): Node[] {
  const seen = new Set<string>([id]);
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const e of index.in.get(current) ?? []) {
      if (!seen.has(e.src)) {
        seen.add(e.src);
        queue.push(e.src);
      }
    }
  }
  seen.delete(id);
  return [...seen]
    .map((s) => index.byId.get(s))
    .filter((n): n is Node => n !== undefined)
    .sort(byName);
}

export const LEVEL_NAMES: Record<Node["level"], string> = {
  group: "Group",
  module: "Module",
  package: "Package",
  class: "Class",
};

export const CHILD_LEVEL: Partial<Record<Node["level"], string>> = {
  group: "modules",
  module: "packages",
  package: "classes",
};

export const exploreUrl = (repo: string, id: string, snapshot?: string) =>
  `/${encodeURIComponent(repo)}/explore?node=${encodeURIComponent(id)}${snapshot === "pre_ai" ? "&snapshot=pre_ai" : ""}`;

const PLURAL: Record<Node["level"], string> = {
  group: "groups",
  module: "modules",
  package: "packages",
  class: "classes",
};
export const levelCount = (level: Node["level"], n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? LEVEL_NAMES[level].toLowerCase() : PLURAL[level]}`;
