import cytoscape from "cytoscape";
import { expect, it } from "vitest";
import { graphStyle } from "./graphStyle";
import { highlightConnections, highlightIssue } from "./graphConnections";
import { highlightDrift, type MapDiff } from "../../../lib/drift-map";

const tokens = {
  getPropertyValue(name: string) {
    return (
      (
        {
          "--color-graph-edge-weak": "#aaaaaa",
          "--color-graph-edge-strong": "#ffffff",
          "--graph-edge-width-min": "1",
          "--graph-edge-width-max": "4.5",
          "--graph-selection": "#b8a6ef",
          "--graph-issue": "#f4925f",
          "--graph-surface": "#131621",
          "--graph-drift-added": "#8ac4f8",
          "--graph-drift-erosion": "#ef9fbb",
          "--graph-drift-healthy": "#8ac4f8",
          "--graph-drift-mixed": "#c7b5f5",
        } as Record<string, string>
      )[name] ?? ""
    );
  },
} as CSSStyleDeclaration;

it("keeps P3's dark nodes and separates arrow tips from node rectangles", () => {
  const styles = graphStyle(tokens);
  expect(
    styles.find((s) => s.selector === "node.directory")?.style,
  ).toMatchObject({ "background-color": "#202436", "border-color": "#454b64" });
  expect(styles.find((s) => s.selector === "edge")?.style).toMatchObject({
    "curve-style": "bezier",
    "target-arrow-shape": "triangle",
    "target-distance-from-node": 6,
    "target-endpoint": "outside-to-node",
    "line-cap": "butt",
  });
});

it("drift reveals new dependencies without changing coupling, and cited-cycle orange wins over drift", () => {
  const cy = cytoscape({
    headless: true, styleEnabled: true, layout: { name: "preset" }, style: graphStyle(tokens),
    elements: [
      ...["a", "b", "c", "d"].map((id, index) => ({ data: { id, label: id }, position: { x: index * 100, y: 20 }, classes: "directory" })),
      { data: { id: "old", source: "a", target: "b", strength: 0 } },
      { data: { id: "new", source: "b", target: "c", strength: 0.5 } },
      { data: { id: "new-cycle", source: "c", target: "a", strength: 1 }, classes: "connection-hidden" },
    ],
  });
  const diff: MapDiff = {
    edges: new Map([["new", "added"], ["new-cycle", "erosion"]]),
    groups: new Map([["a", "erosion"], ["b", "healthy"], ["c", "mixed"]]),
  };
  try {
    const widths = cy.edges().map((edge) => edge.numericStyle("width"));
    const colors = cy.edges().map((edge) => edge.style("line-color"));
    const positions = cy.nodes().map((node) => ({ ...node.position() }));
    highlightConnections(cy, "d"); // drift remains readable even outside the selected neighborhood
    highlightDrift(cy, diff);
    expect(cy.$id("new-cycle").style("visibility")).toBe("visible");
    expect(cy.$id("new").style("label")).toBe("New");
    expect(cy.$id("new-cycle").style("label")).toBe("New · cycle");
    expect(cy.$id("a").style("label")).toContain("! Erosion");
    expect(cy.$id("b").style("label")).toContain("✓ Improved");
    expect(cy.$id("c").style("label")).toContain("± Mixed");
    expect(cy.edges().map((edge) => edge.style("line-color"))).toEqual(colors);
    highlightIssue(cy, new Set(["new-cycle"]));
    expect(cy.$id("new-cycle").style("line-color")).toBe("rgb(244,146,95)");
    expect(cy.$id("new-cycle").style("target-arrow-color")).toBe("rgb(244,146,95)");
    expect(cy.$id("new").style("line-color")).toBe(colors[1]);
    expect(cy.edges().map((edge) => edge.numericStyle("width"))).toEqual(widths);
    expect(cy.nodes().map((node) => node.position())).toEqual(positions);
    highlightIssue(cy, new Set());
    expect(cy.$id("new-cycle").style("line-color")).toBe(colors[2]);
    expect(cy.$id("new-cycle").style("line-style")).toBe("dashed");
    highlightDrift(cy, null);
    expect(cy.$id("new-cycle").style("visibility")).toBe("hidden");
    expect(cy.$id("a").style("label")).toBe("a");
    expect(cy.$id("new").style("label")).toBe("");
    expect(cy.edges().map((edge) => edge.numericStyle("width"))).toEqual(widths);
    expect(cy.nodes().map((node) => node.position())).toEqual(positions);
  } finally { cy.destroy(); }
});

it("issue hue overrides node-selection dimming while retaining continuous widths and arrow colors", () => {
  const cy = cytoscape({
    headless: true,
    styleEnabled: true,
    layout: { name: "preset" },
    style: graphStyle(tokens),
    elements: [
      ...["a", "b", "c"].map((id) => ({
        data: { id, label: id },
        classes: "directory",
      })),
      { data: { id: "weak", source: "a", target: "b", strength: 0 } },
      { data: { id: "medium", source: "b", target: "c", strength: 0.5 } },
      {
        data: { id: "strong", source: "c", target: "a", strength: 1 },
        classes: "connection-hidden",
      },
    ],
  });
  try {
    const widths = cy.edges().map((edge) => edge.numericStyle("width"));
    const colors = cy.edges().map((edge) => edge.style("line-color"));
    expect(widths).toEqual([1, 2.75, 4.5]);
    const positions = cy.nodes().map((node) => node.position());
    highlightConnections(cy, "a");
    highlightIssue(cy, new Set(["strong", "weak"]));
    for (const id of ["weak", "strong"]) {
      const edge = cy.$id(id);
      expect(edge.style("line-color")).toBe("rgb(244,146,95)");
      expect(edge.style("target-arrow-color")).toBe(edge.style("line-color"));
      expect(edge.style("visibility")).toBe("visible");
      expect(edge.numericStyle("opacity")).toBe(1);
    }
    expect(cy.edges().map((edge) => edge.numericStyle("width"))).toEqual(
      widths,
    );
    expect(cy.nodes().map((node) => node.position())).toEqual(positions);
    highlightIssue(cy, new Set());
    expect(cy.$id("strong").style("visibility")).toBe("hidden");
    expect(cy.$id("strong").style("line-color")).toBe(colors[2]);
  } finally {
    cy.destroy();
  }
});
