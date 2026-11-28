/**
 * Measured changes between two snapshots (PLAN §8), computed from both analyses
 * and the analyzer's node match (renames followed). Deterministic: every list is
 * sorted. Only measurements: classifying them as improvement or erosion beyond
 * the PLAN's cycle rule, and the per-dimension verdicts, belong to the drift
 * stage in the analyzer once it lands.
 */
import type { Analysis, Edge, Node } from "../types/analysis";

export type SnapshotMatch = {
  old_sha: string;
  new_sha: string;
  files: Record<string, string>;
  renamed: Record<string, string>;
  nodes: Record<string, string>;
  added: string[];
  removed: string[];
};

export type ArrowChange = {
  src: string;
  dst: string;
  srcName: string;
  dstName: string;
  before: number; // source files, 0 = did not exist
  after: number;
  kind: "added" | "removed" | "grown" | "shrunk";
  /** added or removed together with a module that exists on only one side */
  withModuleChange: boolean;
};

export type MutualPair = {
  /** one of the two modules did not exist in the older snapshot */
  withNewModule: boolean;
  a: string;
  b: string;
  aName: string;
  bName: string;
  before: [number, number];
  after: [number, number];
};

export type Drift = {
  lines: { before: number; after: number };
  languages: { language: string; before: number; after: number }[];
  modules: { before: number; after: number; added: number; removed: number };
  classes: {
    before: number;
    after: number;
    matched: number;
    added: number;
    removed: number;
  };
  files: { kept: number; renamed: number };
  arrows: {
    before: number;
    after: number;
    added: number;
    removed: number;
    /** added + removed between modules that exist in both snapshots */
    betweenKeptModules: number;
    perThousandLines: number;
  };
  changes: ArrowChange[];
  mutual: { appeared: MutualPair[]; broken: MutualPair[] };
};

const lines = (a: Analysis) =>
  a.meta.languages.reduce((s, l) => s + l.lines, 0);
const pairKey = (s: string, d: string) => `${s}\u0000${d}`;

export function computeDrift(
  old: Analysis,
  neu: Analysis,
  match: SnapshotMatch,
): Drift {
  const oldModules = old.nodes.filter((n) => n.level === "module");
  const newModules = neu.nodes.filter((n) => n.level === "module");
  const newNames = new Map(neu.nodes.map((n) => [n.id, n.name]));
  const oldNames = new Map(old.nodes.map((n) => [n.id, n.name]));
  const matchedNew = new Set(
    oldModules.map((m) => match.nodes[m.id]).filter(Boolean),
  );
  const addedModules = new Set(
    newModules.filter((m) => !matchedNew.has(m.id)).map((m) => m.id),
  );
  const removedModules = new Set(
    oldModules.filter((m) => !match.nodes[m.id]).map((m) => m.id),
  );

  // Old module arrows, expressed in new ids where both ends survived.
  const before = new Map<string, { src: string; dst: string; files: number }>();
  const lost: Edge[] = [];
  for (const e of old.edges) {
    if (e.level !== "module") continue;
    const s = match.nodes[e.src];
    const d = match.nodes[e.dst];
    if (!s || !d) {
      lost.push(e);
      continue;
    }
    if (s === d) continue; // two old modules merged into one
    const k = pairKey(s, d);
    const prev = before.get(k);
    before.set(k, {
      src: s,
      dst: d,
      files: Math.max(prev?.files ?? 0, e.source_files),
    });
  }
  const after = new Map<string, { src: string; dst: string; files: number }>();
  for (const e of neu.edges) {
    if (e.level === "module")
      after.set(pairKey(e.src, e.dst), {
        src: e.src,
        dst: e.dst,
        files: e.source_files,
      });
  }

  const nameNew = (id: string) => newNames.get(id) ?? id;
  const changes: ArrowChange[] = [];
  for (const [k, a] of after) {
    const b = before.get(k);
    if (!b) {
      changes.push({
        src: a.src,
        dst: a.dst,
        srcName: nameNew(a.src),
        dstName: nameNew(a.dst),
        before: 0,
        after: a.files,
        kind: "added",
        withModuleChange: addedModules.has(a.src) || addedModules.has(a.dst),
      });
    } else if (a.files !== b.files) {
      changes.push({
        src: a.src,
        dst: a.dst,
        srcName: nameNew(a.src),
        dstName: nameNew(a.dst),
        before: b.files,
        after: a.files,
        kind: a.files > b.files ? "grown" : "shrunk",
        withModuleChange: false,
      });
    }
  }
  for (const [k, b] of before) {
    if (!after.has(k))
      changes.push({
        src: b.src,
        dst: b.dst,
        srcName: nameNew(b.src),
        dstName: nameNew(b.dst),
        before: b.files,
        after: 0,
        kind: "removed",
        withModuleChange: false,
      });
  }
  for (const e of lost)
    changes.push({
      src: e.src,
      dst: e.dst,
      srcName: oldNames.get(e.src) ?? e.src,
      dstName: oldNames.get(e.dst) ?? e.dst,
      before: e.source_files,
      after: 0,
      kind: "removed",
      withModuleChange: true,
    });
  changes.sort(
    (x, y) =>
      Math.abs(y.after - y.before) - Math.abs(x.after - x.before) ||
      x.srcName.localeCompare(y.srcName) ||
      x.dstName.localeCompare(y.dstName),
  );

  const mutualIn = (
    m: Map<string, { src: string; dst: string; files: number }>,
  ) => {
    const out = new Map<string, [string, string, number, number]>();
    for (const { src, dst, files } of m.values()) {
      if (src < dst && m.has(pairKey(dst, src)))
        out.set(pairKey(src, dst), [
          src,
          dst,
          files,
          m.get(pairKey(dst, src))!.files,
        ]);
    }
    return out;
  };
  const mBefore = mutualIn(before);
  const mAfter = mutualIn(after);
  const toPair = (k: string): MutualPair => {
    const [a, b] = k.split("\u0000");
    const x = mBefore.get(k);
    const y = mAfter.get(k);
    return {
      withNewModule: addedModules.has(a) || addedModules.has(b),
      a,
      b,
      aName: nameNew(a),
      bName: nameNew(b),
      before: x ? [x[2], x[3]] : [0, 0],
      after: y ? [y[2], y[3]] : [0, 0],
    };
  };
  const byName = (p: MutualPair, q: MutualPair) =>
    p.aName.localeCompare(q.aName) || p.bName.localeCompare(q.bName);

  const added = changes.filter((c) => c.kind === "added").length;
  const removed = changes.filter((c) => c.kind === "removed").length;
  const kept = changes.filter(
    (c) => (c.kind === "added" || c.kind === "removed") && !c.withModuleChange,
  ).length;
  const newLines = lines(neu);
  const langs = new Set(
    [...old.meta.languages, ...neu.meta.languages].map((l) => l.language),
  );
  const langLines = (a: Analysis, l: string) =>
    a.meta.languages.find((x) => x.language === l)?.lines ?? 0;
  const classCount = (a: Analysis) =>
    a.nodes.filter((n: Node) => n.level === "class").length;

  return {
    lines: { before: lines(old), after: newLines },
    languages: [...langs].sort().map((l) => ({
      language: l,
      before: langLines(old, l),
      after: langLines(neu, l),
    })),
    modules: {
      before: oldModules.length,
      after: newModules.length,
      added: addedModules.size,
      removed: removedModules.size,
    },
    classes: {
      before: classCount(old),
      after: classCount(neu),
      matched: Object.keys(match.nodes).filter((id) => id.startsWith("class:"))
        .length,
      added: match.added.filter((id) => id.startsWith("class:")).length,
      removed: match.removed.filter((id) => id.startsWith("class:")).length,
    },
    files: {
      kept: Object.keys(match.files).length,
      renamed: Object.keys(match.renamed).length,
    },
    arrows: {
      before: old.edges.filter((e) => e.level === "module").length,
      after: after.size,
      added,
      removed,
      betweenKeptModules: kept,
      perThousandLines:
        newLines > 0
          ? Number(((added + removed) / (newLines / 1000)).toFixed(2))
          : 0,
    },
    changes,
    mutual: {
      appeared: [...mAfter.keys()]
        .filter((k) => !mBefore.has(k))
        .map(toPair)
        .sort(byName),
      broken: [...mBefore.keys()]
        .filter((k) => !mAfter.has(k))
        .map(toPair)
        .sort(byName),
    },
  };
}
