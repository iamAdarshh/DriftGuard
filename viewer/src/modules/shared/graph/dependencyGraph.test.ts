// @vitest-environment node
import { describe, expect, it } from "vitest";
import cytoscape from "cytoscape";
import sample from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/analysis.json";
import type { Analysis } from "../../../types/analysis";
import { dependencyGraph } from "./dependencyGraph";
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
    for (const element of allEdges) {
      const edge = analysis.edges.find((item) => item.id === element.data.id)!;
      expect(element.data).toMatchObject({ source: edge.src, target: edge.dst, source_files: edge.source_files, references: edge.references });
    }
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
