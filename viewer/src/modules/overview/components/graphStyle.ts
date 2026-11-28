import type cytoscape from "cytoscape";

export const graphStyle = (
  tokens: CSSStyleDeclaration,
): cytoscape.StylesheetStyle[] => [
  {
    selector: "node, edge",
    style: { "z-index-compare": "manual" },
  },
  {
    selector: "node",
    style: {
      shape: "round-rectangle",
      width: "label",
      height: 50,
      padding: "9px",
      "background-color": "#1c2030",
      "border-width": 1,
      "border-color": "#343a50",
      label: "data(label)",
      color: "#d9dceb",
      "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
      "font-size": 12,
      "text-valign": "center",
      "text-halign": "center",
      "text-wrap": "wrap",
      "overlay-opacity": 0,
      "z-index": 20,
    },
  },
  {
    selector: "node.directory",
    style: {
      width: 180,
      height: 56,
      "background-color": "#202436",
      "border-color": "#454b64",
      color: "#e2e5f0",
    },
  },
  {
    selector: "edge",
    style: {
      "curve-style": "bezier",
      "target-arrow-shape": "triangle",
      "target-arrow-color": tokens.getPropertyValue("--color-graph-edge-weak").trim(),
      "arrow-scale": 1.2,
      "target-distance-from-node": 6,
      "source-distance-from-node": 3,
      "target-endpoint": "outside-to-node",
      "source-endpoint": "outside-to-node",
      "line-cap": "butt",
      "line-color": tokens.getPropertyValue("--color-graph-edge-weak").trim(),
      width: Number(tokens.getPropertyValue("--graph-edge-width").trim()),
      "source-arrow-shape": "none",
      opacity: 0.28,
      "overlay-padding": 8,
      "z-index": 0,
    },
  },
  {
    selector: "edge.strong",
    style: {
      "line-color": tokens.getPropertyValue("--color-graph-edge-strong").trim(),
      "target-arrow-color": tokens.getPropertyValue("--color-graph-edge-strong").trim(),
      width: Number(tokens.getPropertyValue("--graph-edge-width-strong").trim()),
      opacity: 0.62,
    },
  },
  {
    selector: "edge.connection-hidden",
    style: { visibility: "hidden" },
  },
  {
    selector: "node.connection-focused",
    style: { "z-index": 30 },
  },
  {
    selector: "edge.connection-focused",
    style: { "z-index": 40, opacity: 1 },
  },
  {
    selector: "node.connection-selected",
    style: {
      "border-color": tokens.getPropertyValue("--graph-selection").trim(),
      "border-width": 3,
      "z-index": 100,
    },
  },
  {
    selector: "edge.connection-selected",
    style: {
      visibility: "visible",
      "z-index": 45,
      "underlay-color": tokens.getPropertyValue("--graph-selection").trim(),
      "underlay-opacity": 0.3,
      "underlay-padding": 4,
    },
  },
  {
    selector: "edge.drift-added",
    style: {
      visibility: "visible", opacity: 1, "line-style": "dashed",
      "underlay-color": tokens.getPropertyValue("--graph-drift-added").trim(),
      "underlay-opacity": 0.3, "underlay-padding": 4,
      label: "data(drift_label)",
      color: tokens.getPropertyValue("--graph-drift-added").trim(),
      "font-size": 11, "text-rotation": "autorotate",
      "text-background-color": tokens.getPropertyValue("--graph-surface").trim(), "text-background-opacity": 1,
      "text-background-padding": "3px",
    },
  },
  {
    selector: "node.drift-node",
    style: { label: "data(drift_label)", "border-width": 3, opacity: 1 },
  },
  ...(["erosion", "healthy", "mixed"] as const).map((mark) => ({
    selector: `node.drift-${mark}`,
    style: { "border-color": tokens.getPropertyValue(`--graph-drift-${mark}`).trim() },
  })),
  {
    selector: "node.drift-node.connection-selected",
    style: {
      "underlay-color": tokens.getPropertyValue("--graph-selection").trim(),
      "underlay-opacity": 0.3, "underlay-padding": 8,
    },
  },
  {
    selector: ".connection-dimmed",
    style: { opacity: 0.15 },
  },
  {
    selector: "node.connection-dimmed:not(.issue-node)",
    style: {
      "background-color": tokens.getPropertyValue("--graph-node-muted").trim(),
      "border-color": tokens.getPropertyValue("--graph-node-muted").trim(),
      "z-index": 5,
    },
  },
  {
    selector: "edge.issue-highlighted",
    style: {
      "line-color": tokens.getPropertyValue("--graph-issue").trim(),
      "target-arrow-color": tokens.getPropertyValue("--graph-issue").trim(),
      visibility: "visible",
      opacity: 1,
      "line-style": "dashed",
      "underlay-color": tokens.getPropertyValue("--graph-issue").trim(),
      color: tokens.getPropertyValue("--graph-issue").trim(),
      "z-index": 90,
    },
  },
  {
    selector: "node.issue-node",
    style: {
      "border-color": tokens.getPropertyValue("--graph-issue").trim(),
      "border-width": 2.5,
      opacity: 1,
      "z-index": 80,
    },
  },
];
