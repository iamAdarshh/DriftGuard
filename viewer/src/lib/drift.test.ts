import { describe, expect, it } from "vitest";
import type { Analysis } from "../types/analysis";
import { computeDrift, type SnapshotMatch } from "./drift";

const metrics = { lines: 10, classes: 1, commits: 1, authors: 1, files: 1, methods: 1, max_branches: 0 };
const mod = (id: string) => ({ id, name: id.replace("module:", ""), level: "module", parent: null, path: "", language: "java", metrics });
const edge = (src: string, dst: string, files: number) => ({
  id: `${src}->${dst}`, src, dst, level: "module", source_files: files, references: files, kinds: ["import"], type_only: false,
});
function analysis(modules: string[], edges: ReturnType<typeof edge>[], lines: number): Analysis {
  return {
    meta: { languages: [{ language: "java", files: 1, lines }] },
    nodes: modules.map(mod),
    edges,
  } as unknown as Analysis;
}

// old: a, b, c, gone.   new: a, b2 (= b renamed), c, fresh.
const OLD = analysis(
  ["module:a", "module:b", "module:c", "module:gone"],
  [edge("module:a", "module:b", 5), edge("module:b", "module:c", 3), edge("module:c", "module:b", 2), edge("module:a", "module:gone", 4)],
  1000,
);
const NEW = analysis(
  ["module:a", "module:b2", "module:c", "module:fresh"],
  [
    edge("module:a", "module:b2", 9), // grown, through the rename
    edge("module:b2", "module:a", 1), // new: makes a ⇄ b2 a two-way dependency
    edge("module:b2", "module:c", 3), // unchanged; c -> b2 gone, so b ⇄ c is broken
    edge("module:fresh", "module:a", 2), // added with a new module
    edge("module:a", "module:fresh", 1),
  ],
  2000,
);
const MATCH: SnapshotMatch = {
  old_sha: "o", new_sha: "n", files: {}, renamed: { "B.java": "B2.java" }, added: ["class:X"], removed: [],
  nodes: { "module:a": "module:a", "module:b": "module:b2", "module:c": "module:c", "class:A": "class:A" },
};

describe("computeDrift", () => {
  const d = computeDrift(OLD, NEW, MATCH);

  it("follows renames instead of counting them as new arrows", () => {
    const grown = d.changes.find((c) => c.src === "module:a" && c.dst === "module:b2");
    expect(grown).toMatchObject({ kind: "grown", before: 5, after: 9, withModuleChange: false });
  });

  it("separates arrows that come with a new or removed module", () => {
    expect(d.changes.find((c) => c.src === "module:fresh")).toMatchObject({ kind: "added", withModuleChange: true });
    expect(d.changes.find((c) => c.dst === "module:gone")).toMatchObject({ kind: "removed", withModuleChange: true });
    expect(d.arrows).toMatchObject({ before: 4, after: 5, added: 3, removed: 2, betweenKeptModules: 2 });
  });

  it("finds two-way dependencies that appeared and broke", () => {
    expect(d.mutual.appeared.map((p) => [p.aName, p.bName, p.withNewModule])).toEqual([
      ["a", "b2", false],
      ["a", "fresh", true],
    ]);
    expect(d.mutual.broken.map((p) => [p.aName, p.bName, p.before])).toEqual([["b2", "c", [3, 2]]]);
  });

  it("counts modules, classes and lines", () => {
    expect(d.modules).toEqual({ before: 4, after: 4, added: 1, removed: 1 });
    expect(d.lines).toEqual({ before: 1000, after: 2000 });
    expect(d.classes).toMatchObject({ matched: 1, added: 1, removed: 0 });
    expect(d.files.renamed).toBe(1);
    expect(d.arrows.perThousandLines).toBe(2.5);
  });

  it("is deterministic", () => expect(computeDrift(OLD, NEW, MATCH)).toEqual(d));
});
