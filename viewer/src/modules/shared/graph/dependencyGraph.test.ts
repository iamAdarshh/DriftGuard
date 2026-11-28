// @vitest-environment node
import { describe, expect, it } from "vitest";
import cytoscape from "cytoscape";
import sample from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/analysis.json";
import type { Analysis } from "../../../types/analysis";
import { dependencyGraph, GRAY_INTENSITY_CEILING } from "./dependencyGraph";
import { dependencyLayout } from "./layout";

const base = sample as unknown as Analysis;
function weightedProgram(): Analysis {
  const weights = [1, 2, 10, 100];
  let index = 0;
  return { ...base, edges: base.edges.map((edge) => edge.level === "module" ? { ...edge, source_files: weights[index++], references: 999 - index } : edge) };
}

describe("shared overview/Explore/drift coupling graph", () => {
  it("scales by source files, keeps directions and counts, and includes hidden edges in the layout", () => {
    const analysis = weightedProgram();
    const capped = dependencyGraph(analysis, "module", 1);
    const all = dependencyGraph(analysis, "module", Infinity);
    expect(capped.nodes).toHaveLength(4);
    expect(capped.connections).toHaveLength(4);
    const cappedEdges = capped.elements.filter((element) => element.data.source);
    const allEdges = all.elements.filter((element) => element.data.source);
    expect(cappedEdges.map((edge) => edge.data)).toEqual(allEdges.map((edge) => edge.data));
    expect(cappedEdges.filter((edge) => edge.classes === "connection-hidden")).toHaveLength(3);
    expect(allEdges.every((edge) => edge.classes === "")).toBe(true);
    const strengths = allEdges.map((edge) => edge.data.strength as number);
    expect(strengths[0]).toBe(1);
    expect(strengths[3]).toBe(0);
    expect(new Set(strengths).size).toBe(4);
    const intensities = allEdges.map((edge) => edge.data.intensity as number);
    const white = allEdges.filter((edge) => edge.data.intensity === 1);
    for (const node of all.nodes) {
      expect(white.filter((edge) => edge.data.source === node.id || edge.data.target === node.id).length).toBeLessThanOrEqual(2);
    }
    for (const value of intensities) expect(value === 1 || value <= GRAY_INTENSITY_CEILING).toBe(true);
    expect(intensities[0]).toBe(1);
    for (const element of allEdges) {
      const edge = analysis.edges.find((item) => item.id === element.data.id)!;
      expect(element.data).toMatchObject({ source: edge.src, target: edge.dst, source_files: edge.source_files, references: edge.references });
    }
  });

  it("reserves white for the strongest connections even when the per-node budget allows more", () => {
    // Twelve isolated pairs: every edge wins its endpoints' budget, so only the top-8 cut applies.
    const pairs = Array.from({ length: 12 }, (_, index) => index);
    const node = base.nodes.find((item) => item.level === "module")!;
    const edge = base.edges.find((item) => item.level === "module")!;
    const analysis: Analysis = {
      ...base,
      nodes: pairs.flatMap((index) => [`s${index}`, `t${index}`].map((id) => ({ ...node, id, name: id }))),
      edges: pairs.map((index) => ({ ...edge, id: `e${String(index).padStart(2, "0")}`, src: `s${index}`, dst: `t${index}`, source_files: index + 1 })),
    };
    const white = dependencyGraph(analysis, "module").elements
      .filter((element) => element.data.source && element.data.intensity === 1)
      .map((element) => element.data.source_files as number);
    expect(white.sort((a, b) => b - a)).toEqual([12, 11, 10, 9, 8, 7, 6, 5]);
  });

  it("starts from the same positions and gives strong edges shorter target lengths without random animation", () => {
    const graph = dependencyGraph(weightedProgram(), "module");
    const cy = cytoscape({ headless: true, elements: graph.elements, layout: { name: "preset" } });
    try {
      expect(dependencyLayout).toMatchObject({ name: "fcose", quality: "proof", randomize: false, animate: false });
      const targetLength = dependencyLayout.idealEdgeLength as (edge: cytoscape.EdgeSingular) => number;
      const weak = cy.edges().filter((edge) => edge.data("source_files") === 1)[0];
      const strong = cy.edges().filter((edge) => edge.data("source_files") === 100)[0];
      expect(targetLength(strong)).toBeLessThan(targetLength(weak));
      for (const node of graph.nodes) expect(cy.$id(node.id).position()).toEqual(node.position);
    } finally { cy.destroy(); }
  });
});
