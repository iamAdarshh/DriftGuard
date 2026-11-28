import cytoscape from "cytoscape";
import { expect, it } from "vitest";
import sample from "../../../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import type { Analysis } from "../../../types/analysis";
import { graphStyle } from "./graphStyle";
import {
  highlightConnections,
  highlightIssue,
  issueEdgeIds,
} from "./graphConnections";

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

it("projects only the selected cycle's arrows to groups", () => {
  const analysis = sample as unknown as Analysis;
  const unrelated = {
    ...analysis.edges.find((e) => e.level === "group")!,
    id: "unrelated",
    src: "group:outside",
  };
  const ids = issueEdgeIds(
    { ...analysis, edges: [...analysis.edges, unrelated] },
    analysis.findings[0],
    "group",
  );
  expect(ids).toEqual(
    new Set(analysis.edges.filter((e) => e.level === "group").map((e) => e.id)),
  );
  expect(ids.has("unrelated")).toBe(false);
  expect(issueEdgeIds(analysis, null, "group").size).toBe(0);
});
