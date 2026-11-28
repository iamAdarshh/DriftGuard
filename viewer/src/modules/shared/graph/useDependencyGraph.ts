import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { removeOverlaps, runDependencyLayout } from "./layout";
import { graphStyle } from "../../overview/components/graphStyle";
import { highlightConnections, highlightIssue } from "../../overview/components/graphConnections";
import { highlightDrift, type MapDiff } from "../../../lib/drift-map";

const NO_ISSUE: ReadonlySet<string> = new Set();

/** Shared renderer lifecycle; selection and drift changes never rerun the layout. */
export function useDependencyGraph({
  elements, selectedId, onSelect, issueEdges = NO_ISSUE, diff = null, active = true,
}: {
  elements: ElementDefinition[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  issueEdges?: ReadonlySet<string>;
  diff?: MapDiff | null;
  active?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [zoom, setZoom] = useState(100);
  const select = useEffectEvent(onSelect);
  useEffect(() => {
    if (!active || !containerRef.current) return;
    const cy = cytoscape({
      // cytoscape keeps and mutates the position objects it is given; clone so a
      // re-created graph starts from the original positions, not the last layout.
      container: containerRef.current, elements: structuredClone(elements),
      style: graphStyle(getComputedStyle(containerRef.current)),
      layout: { name: "preset" }, minZoom: 0.04, maxZoom: 1.6,
    });
    cyRef.current = cy;
    runDependencyLayout(cy);
    removeOverlaps(cy);
    const container = containerRef.current;
    const updateZoom = () => setZoom(Math.round(cy.zoom() * 100));
    let size = { width: 0, height: 0 };
    // Refit only when the container's box really changes; selection restyles
    // must never move or rescale the graph.
    const fitGraph = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (width === size.width && height === size.height) return;
      size = { width, height };
      cy.resize();
      cy.fit(cy.nodes(), 40);
      updateZoom();
    };
    cy.on("zoom", updateZoom);
    cy.on("tap", (event) => select(event.target === cy ? null : event.target.id()));
    fitGraph();
    const observer = new ResizeObserver(fitGraph);
    observer.observe(container);
    return () => { observer.disconnect(); cy.destroy(); cyRef.current = null; };
  }, [elements, active]);
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      highlightConnections(cy, selectedId);
      highlightDrift(cy, diff);
      highlightIssue(cy, issueEdges);
    });
  }, [elements, active, selectedId, issueEdges, diff]);
  const changeZoom = (factor: number) => {
    const cy = cyRef.current;
    if (cy) cy.zoom(Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor)));
  };
  return { containerRef, zoom, changeZoom };
}
