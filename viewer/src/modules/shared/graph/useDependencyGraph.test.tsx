import { render } from "@testing-library/react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { afterEach, expect, it, vi } from "vitest";
import type { MapDiff } from "../../../lib/drift-map";
import { useDependencyGraph } from "./useDependencyGraph";

const state = vi.hoisted(() => ({ instances: [] as Core[] }));
// Exercise React's real lifecycle and real graph styles without a canvas or browser.
vi.mock("cytoscape", async () => {
  const actual = await vi.importActual<{ default: typeof cytoscape }>("cytoscape");
  const create = Object.assign(vi.fn((options: cytoscape.CytoscapeOptions) => {
    const cy = actual.default({ ...options, container: undefined, headless: true, styleEnabled: true, layout: { name: "preset" } });
    state.instances.push(cy);
    return cy;
  }), { use: vi.fn() });
  return { default: create };
});

// fcose is not registered in the mocked cytoscape; layout is covered in dependencyGraph.test.ts.
vi.mock("./layout", async (importActual) => ({ ...await importActual<typeof import("./layout")>(), runDependencyLayout: vi.fn() }));

const elements: ElementDefinition[] = [
  { data: { id: "a", label: "a" }, position: { x: 0, y: 0 } },
  { data: { id: "b", label: "b" }, position: { x: 200, y: 0 } },
  { data: { id: "a-b", source: "a", target: "b", source_files: 1 } },
];
const noIssue = new Set<string>();
function Harness({ diff, selectedId, issueEdges = noIssue, data = elements }: { diff: MapDiff | null; selectedId: string | null; issueEdges?: Set<string>; data?: ElementDefinition[] }) {
  const { containerRef } = useDependencyGraph({ elements: data, selectedId, onSelect: () => {}, diff, issueEdges });
  return <div ref={containerRef} />;
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); state.instances.length = 0; });

it("changing drift, issue or selection does not recreate the graph or move nodes; changing graph data does", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => name === "--graph-edge-width" ? "1.2" : name === "--graph-edge-width-strong" ? "2.2" : "#ffffff" }));
  const view = render(<Harness diff={null} selectedId={null} />);
  const cy = state.instances[0];
  const positions = cy.nodes().map((node) => ({ ...node.position() }));
  const widths = cy.edges().map((edge) => edge.numericStyle("width"));
  const diff: MapDiff = { edges: new Map([["a-b", "erosion"]]), groups: new Map([["a", "erosion"]]) };
  view.rerender(<Harness diff={diff} selectedId="a" issueEdges={new Set(["a-b"])} />);
  expect(cytoscape).toHaveBeenCalledTimes(1);
  expect(cy.$id("a-b").hasClass("issue-highlighted")).toBe(true);
  view.rerender(<Harness diff={null} selectedId={null} />);
  expect(cytoscape).toHaveBeenCalledTimes(1);
  expect(cy.$id("a-b").hasClass("drift-added")).toBe(false);
  expect(cy.$id("a-b").hasClass("issue-highlighted")).toBe(false);
  expect(cy.nodes().map((node) => node.position())).toEqual(positions);
  expect(cy.edges().map((edge) => edge.numericStyle("width"))).toEqual(widths);
  view.rerender(<Harness diff={null} selectedId={null} data={[...elements]} />);
  expect(cytoscape).toHaveBeenCalledTimes(2);
  expect(cy.destroyed()).toBe(true);
  const replacement = state.instances[1];
  view.unmount();
  expect(replacement.destroyed()).toBe(true);
});
