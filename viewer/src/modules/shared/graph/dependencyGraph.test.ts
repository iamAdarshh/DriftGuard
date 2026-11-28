// @vitest-environment node
import { describe, expect, it } from "vitest";
import cytoscape from "cytoscape";
import sample from "../../../../tests/data/sample-results/acme-drift/9cc643247410747388460df2bb2ef5850f4e8228/analysis.json";
import type { Analysis } from "../../../types/analysis";
import { dependencyGraph, EMPHASIZED_EDGES } from "./dependencyGraph";
import { dependencyLayout, runDependencyLayout } from "./layout";

const base = sample as unknown as Analysis;
function weightedProgram(): Analysis {
  const weights = [1, 2, 10, 100];
  let index = 0;
  return { ...base, edges: base.edges.map((edge) => edge.level === "module" ? { ...edge, source_files: weights[index++], references: 999 - index } : edge) };
}

describe("shared overview/Explore/drift coupling graph", () => {
  it("scales by source files, keeps directions and counts, and emits capped edges as hidden", () => {
    const analysis = weightedProgram();
    const capped = dependencyGraph(analysis, "module", 1);
    const all = dependencyGraph(analysis, "module", Infinity);
    expect(capped.nodes).toHaveLength(4);
    expect(capped.connections).toHaveLength(4);
    const cappedEdges = capped.elements.filter((element) => element.data.source);
    const allEdges = all.elements.filter((element) => element.data.source);
    expect(cappedEdges.map((edge) => edge.data)).toEqual(allEdges.map((edge) => edge.data));
    // Four edges, all within the top 8: every one is "strong"; the cap only hides.
    expect(cappedEdges.map((edge) => edge.classes)).toEqual(["strong", "strong connection-hidden", "strong connection-hidden", "strong connection-hidden"]);
    expect(allEdges.every((edge) => edge.classes === "strong")).toBe(true);
    for (const element of allEdges) {
      const edge = analysis.edges.find((item) => item.id === element.data.id)!;
      expect(element.data).toMatchObject({ source: edge.src, target: edge.dst, source_files: edge.source_files, references: edge.references });
    }
  });

  it("emphasises exactly the strongest connections by source files, with no per-node budget", () => {
    // A hub with twelve leaves: all of its strongest links are emphasised.
    const leaves = Array.from({ length: 12 }, (_, index) => index);
    const node = base.nodes.find((item) => item.level === "module")!;
    const edge = base.edges.find((item) => item.level === "module")!;
    const analysis: Analysis = {
      ...base,
      nodes: ["hub", ...leaves.map((index) => `t${index}`)].map((id) => ({ ...node, id, name: id })),
      edges: leaves.map((index) => ({ ...edge, id: `e${String(index).padStart(2, "0")}`, src: "hub", dst: `t${index}`, source_files: index + 1 })),
    };
    const strong = dependencyGraph(analysis, "module").elements
      .filter((element) => element.data.source && element.classes?.includes("strong"))
      .map((element) => element.data.source_files as number);
    expect(strong).toHaveLength(EMPHASIZED_EDGES);
    expect(strong).toEqual([12, 11, 10, 9, 8, 7, 6, 5]);
  });

  it("clusters only by the shown edges: hidden ones do not move any node", () => {
    const analysis = weightedProgram();
    const positionsOf = (elements: cytoscape.ElementDefinition[]) => {
      const cy = cytoscape({ headless: true, styleEnabled: true, elements: structuredClone(elements), layout: { name: "preset" } });
      try {
        runDependencyLayout(cy);
        return cy.nodes().map((node) => ({ id: node.id(), ...node.position() }));
      } finally { cy.destroy(); }
    };
    const capped = dependencyGraph(analysis, "module", 1).elements;
    const withoutHidden = capped.filter((element) => !element.classes?.includes("connection-hidden"));
    expect(withoutHidden.length).toBeLessThan(capped.length);
    expect(positionsOf(capped)).toEqual(positionsOf(withoutHidden));
    expect(positionsOf(capped)).not.toEqual(positionsOf(dependencyGraph(analysis, "module", Infinity).elements));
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
