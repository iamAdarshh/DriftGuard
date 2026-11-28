// @vitest-environment node
import { describe, expect, it } from "vitest";
import head from "../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/analysis.json";
import changes from "../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/drift-d1beff80e213927028166bf15bc76ffcdea32dbd.json";
import type { Analysis } from "../types/analysis";
import type { DriftFile } from "./drift-file";
import { driftOnMap } from "./drift-map";

const analysis = head as unknown as Analysis;
const file = changes as DriftFile;

// Parsed program: a <-> b appeared, b <-> c was broken, and new module d imports a.
// Put a/b/c in Core and d in Extensions to exercise group aggregation as well.
function withGroups(coreModules = ["module:a", "module:b", "module:c"]): Analysis {
  const group = analysis.nodes.find((node) => node.level === "group")!;
  const core = { ...group, id: "group:core", name: "Core" };
  const extensions = { ...group, id: "group:extensions", name: "Extensions" };
  return {
    ...analysis,
    nodes: [core, extensions, ...analysis.nodes.filter((node) => node.level !== "group").map((node) => node.level === "module" ? { ...node, parent: coreModules.includes(node.id) ? core.id : extensions.id } : node)],
  };
}

describe("drift evidence on the current dependency graph", () => {
  it("maps module arrows exactly: new b -> a is cyclic, new d -> a is neutral, removed c -> b is absent", () => {
    const { diff } = driftOnMap(file, analysis, "module");
    expect([...diff.edges]).toEqual([["module:b->module:a", "erosion"], ["module:d->module:a", "added"]]);
    expect(diff.edges.has("module:c->module:b")).toBe(false);
    expect(diff.edges.has("module:a->module:b")).toBe(false);
    expect(diff.groups).toEqual(new Map([["module:a", "erosion"], ["module:b", "mixed"], ["module:c", "healthy"]]));
    expect(diff.groups.has("module:d")).toBe(false); // new code is neutral
  });

  it("rolls up a completely new group dependency and keeps mixed events in the group label", () => {
    const { diff, rows } = driftOnMap(file, withGroups());
    expect([...diff.edges]).toEqual([["group:extensions->group:core", "added"]]);
    expect([...diff.groups]).toEqual([["group:core", "mixed"]]);
    expect(rows.find((row) => row.group === "group:core")).toMatchObject({ erosions: 1, improvements: 1 });
    expect(rows.find((row) => row.group === "group:extensions")).toMatchObject({ newArrows: 1, newArrowsInCycles: 0 });
  });

  it("does not call an aggregate arrow new when it contains an existing module dependency", () => {
    // a/c are Core; b/d are Extensions. Old b -> c already connects Extensions -> Core.
    // Adding b -> a and d -> a must not paint that aggregate arrow as a new dependency.
    const { diff, rows } = driftOnMap(file, withGroups(["module:a", "module:c"]));
    expect(diff.edges.size).toBe(0);
    expect(rows.find((row) => row.group === "group:extensions")).toMatchObject({ newArrows: 2, newArrowsInCycles: 1 });
  });

  it("does not mark neutral events or nodes that cannot be placed in the current graph", () => {
    const neutral: DriftFile = { ...file, arrows: [], events: file.events.map((event) => ({ ...event, classification: "neutral" })) };
    expect(driftOnMap(neutral, analysis).diff.groups.size).toBe(0);
    const missing: DriftFile = { ...file, arrows: [], events: [{ ...file.events[0], nodes: ["removed-module"] }] };
    expect(driftOnMap(missing, analysis).rows).toEqual([]);
  });
});
