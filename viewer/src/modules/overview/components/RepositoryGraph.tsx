import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import type { Analysis } from "../../../types/analysis";

const graphStyle: cytoscape.StylesheetJson = [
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
      "curve-style": "straight",
      "line-color": "#42465a",
      width: 1.2,
      "target-arrow-shape": "none",
      "source-arrow-shape": "none",
      opacity: 0.28,
    },
  },
  {
    selector: "edge.strong",
    style: { width: 2.2, opacity: 0.62, "line-color": "#777e9a" },
  },
  {
    selector: "edge.risk-edge",
    style: { "line-color": "#a8814b", width: 2.1 },
  },
];

const MAX_VISIBLE_EDGES = 28;
const EMPHASIZED_EDGES = 8;

function graphData(analysis: Analysis) {
  const groupedNodes = analysis.nodes.filter((node) => node.level === "group");
  const nodes = groupedNodes.length
    ? groupedNodes
    : analysis.nodes.filter((node) => node.level === "module");
  const nodeIds = new Set(nodes.map((node) => node.id));
  const level = groupedNodes.length ? "group" : "module";
  const connections = analysis.edges
    .filter(
      (edge) =>
        edge.level === level && nodeIds.has(edge.src) && nodeIds.has(edge.dst),
    )
    .sort(
      (a, b) =>
        b.references - a.references ||
        b.source_files - a.source_files ||
        a.src.localeCompare(b.src) ||
        a.dst.localeCompare(b.dst),
    );
  const displayedConnections = connections.slice(0, MAX_VISIBLE_EDGES);
  const elements: ElementDefinition[] = nodes.map((node) => ({
    data: {
      id: node.id,
      label: `${node.name}\n${node.metrics.files.toLocaleString()} files`,
    },
    position: node.position ?? { x: 0, y: 0 },
    classes: "directory",
  }));
  displayedConnections.forEach((edge, index) => {
    elements.push({
      data: { id: edge.id, source: edge.src, target: edge.dst },
      classes: index < EMPHASIZED_EDGES ? "edge strong" : "edge",
    });
  });
  return {
    elements,
    nodes,
    connections,
    displayedConnections,
    level,
  };
}

function RepositoryGraph({ analysis }: { analysis: Analysis }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [zoom, setZoom] = useState(100);
  const { elements, nodes, connections, displayedConnections, level } =
    graphData(analysis);

  useEffect(() => {
    if (!containerRef.current) return;
    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: graphStyle,
      layout: { name: "preset", fit: false },
      minZoom: 0.08,
      maxZoom: 1.6,
    });
    cyRef.current = cy;
    const updateZoom = () => setZoom(Math.round(cy.zoom() * 100));
    const fitGraph = () => {
      cy.fit(cy.nodes(), 56);
      updateZoom();
    };
    cy.on("zoom", updateZoom);
    fitGraph();
    const resizeObserver = new ResizeObserver(fitGraph);
    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      cy.off("zoom", updateZoom);
      cy.destroy();
      cyRef.current = null;
    };
  }, [analysis]);

  const changeZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    const next = Math.max(
      cy.minZoom(),
      Math.min(cy.maxZoom(), cy.zoom() * factor),
    );
    cy.zoom(next);
    setZoom(Math.round(next * 100));
  };

  return (
    <>
      <div className="absolute inset-x-5 bottom-[88px] top-[148px] bg-[radial-gradient(#252939_0.8px,transparent_0.8px)] bg-[length:40px_40px] max-[640px]:inset-x-2 max-[640px]:bottom-[78px] max-[640px]:top-[122px]">
        <div
          className="size-full"
          ref={containerRef}
          aria-label="Interactive repository dependency graph"
          role="presentation"
        />
      </div>
      <details className="absolute left-10 top-[155px] z-20 max-w-[260px] rounded-lg border border-[#393d4d] bg-[#1c2030] p-3 text-sm text-[#d9dceb] focus-within:outline focus-within:outline-2 focus-within:outline-[#b8a6ef] max-[640px]:left-4 max-[640px]:top-[128px]">
        <summary className="cursor-pointer font-semibold">
          Graph as a list ({nodes.length}{" "}
          {level === "group" ? "groups" : "modules"} ·{" "}
          {displayedConnections.length}/{connections.length} links shown)
        </summary>
        <ul className="mt-2 max-h-[360px] space-y-1 overflow-auto">
          {nodes.map((node) => (
            <li key={node.id}>
              {node.name} — {node.metrics.files.toLocaleString()} files
            </li>
          ))}
          {connections.map((edge) => (
            <li key={edge.id}>
              {nodes.find((node) => node.id === edge.src)?.name} →{" "}
              {nodes.find((node) => node.id === edge.dst)?.name} —{" "}
              {edge.references.toLocaleString()} references
            </li>
          ))}
          {nodes.length === 0 && (
            <li>No precomputed groups or modules are available.</li>
          )}
        </ul>
      </details>
      <p className="pointer-events-none absolute right-10 top-[155px] z-10 rounded-md bg-[#171b29]/90 px-3 py-2 text-xs text-[#aeb4c8] max-[640px]:right-4 max-[640px]:top-[128px]">
        {nodes.length} {level === "group" ? "groups" : "modules"} · showing{" "}
        {displayedConnections.length} of {connections.length} connections
      </p>
      <div className="absolute inset-x-10 bottom-6 flex h-[60px] items-end justify-between border-t border-[#303341] pb-px max-[640px]:inset-x-[18px] max-[640px]:bottom-[18px] max-[640px]:h-[54px]">
        <div className="flex items-center gap-7 text-[15px] text-[#9298ab] max-[640px]:gap-3 max-[640px]:text-[10px]">
          <span className="flex items-center gap-2.5 max-[640px]:gap-1">
            <i className="h-px w-6 bg-[#777e9a]" />
            Strongest connections
          </span>
        </div>
        <div className="flex h-11 items-center gap-2 rounded-xl border border-[#393d4d] bg-[#232634] px-2 text-[#c0c2ce] max-[640px]:h-[35px] max-[640px]:gap-0.5">
          <button
            className="grid size-[34px] place-items-center rounded-md hover:bg-white/10 max-[640px]:size-7"
            onClick={() => changeZoom(1 / 1.15)}
            aria-label="Zoom out"
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <span className="min-w-[58px] text-center text-sm max-[640px]:min-w-[37px] max-[640px]:text-[11px]">
            {zoom}%
          </span>
          <button
            className="grid size-[34px] place-items-center rounded-md hover:bg-white/10 max-[640px]:size-7"
            onClick={() => changeZoom(1.15)}
            aria-label="Zoom in"
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}

export default RepositoryGraph;
