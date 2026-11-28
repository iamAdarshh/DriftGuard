import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Minus, Plus } from "lucide-react";
import type { Analysis } from "../../../types/analysis";
import fcose from "cytoscape-fcose";
import { graphStyle } from "./graphStyle";
import { useCycleReferences } from "../../../lib/data";
import { issueEdgeIds } from "../../../lib/cycleHighlight";
import {
  connectionStrength,
  highlightConnections,
  highlightIssue,
} from "./graphConnections";

cytoscape.use(fcose);

const layoutOptions: fcose.FcoseLayoutOptions = {
  name: "fcose",
  quality: "proof",
  randomize: false,
  animate: false,
  fit: false,
  packComponents: false,
  nodeDimensionsIncludeLabels: true,
  nodeRepulsion: () => 9000,
  idealEdgeLength: (edge: cytoscape.EdgeSingular) => {
    const weight = Number(edge.data("source_files")) || 1;
    return Math.max(70, 220 / Math.sqrt(weight));
  },
  numIter: 2500,
};

const MAX_VISIBLE_EDGES = 28;

function graphData(analysis: Analysis) {
  const groupedNodes = analysis.nodes.filter((node) => node.level === "group");
  const nodes = groupedNodes.length
    ? groupedNodes
    : analysis.nodes.filter((node) => node.level === "module");
  const nodeIds = new Set(nodes.map((node) => node.id));
  const level: "group" | "module" = groupedNodes.length ? "group" : "module";
  const connections = analysis.edges
    .filter(
      (edge) =>
        edge.level === level && nodeIds.has(edge.src) && nodeIds.has(edge.dst),
    )
    .sort(
      (a, b) =>
        b.source_files - a.source_files ||
        b.references - a.references ||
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
  const weights = connections.map((edge) => edge.source_files);
  connections.forEach((edge, index) => {
    elements.push({
      data: {
        id: edge.id,
        source: edge.src,
        target: edge.dst,
        source_files: edge.source_files,
        references: edge.references,
        strength: connectionStrength(edge.source_files, weights),
      },
      classes: index < MAX_VISIBLE_EDGES ? "" : "connection-hidden",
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
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("graphSelection");
  const { elements, nodes, connections, level } = useMemo(
    () => graphData(analysis),
    [analysis],
  );
  const selectedIssue =
    analysis.findings.find(
      (finding) => finding.id === searchParams.get("issue"),
    ) ?? null;
  const evidence = useCycleReferences(
    analysis.meta.repo,
    selectedIssue?.type === "dependency_cycle" ? analysis.meta.sha : null,
  );
  const issueEdges = useMemo(
    () =>
      issueEdgeIds(
        analysis,
        selectedIssue,
        level,
        evidence.status === "ready" ? evidence.data : null,
      ),
    [analysis, selectedIssue, level, evidence],
  );
  const visibleConnections = connections.filter(
    (edge, index) => index < MAX_VISIBLE_EDGES || issueEdges.has(edge.id),
  );

  const select = (id: string | null) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (id && id !== previous.get("graphSelection"))
          next.set("graphSelection", id);
        else next.delete("graphSelection");
        return next;
      },
      { replace: true },
    );
  };
  const selectFromGraph = useEffectEvent(select);

  useEffect(() => {
    if (!containerRef.current) return;
    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: graphStyle(getComputedStyle(containerRef.current)),
      layout: layoutOptions,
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
    cy.on("tap", (event) => {
      const id: string | null = event.target === cy ? null : event.target.id();
      selectFromGraph(id);
    });
    fitGraph();
    const resizeObserver = new ResizeObserver(fitGraph);
    resizeObserver.observe(containerRef.current);
    return () => {
      resizeObserver.disconnect();
      cy.off("zoom", updateZoom);
      cy.destroy();
      cyRef.current = null;
    };
  }, [elements]);

  useEffect(() => {
    if (!cyRef.current) return;
    highlightConnections(cyRef.current, selectedId);
    highlightIssue(cyRef.current, issueEdges);
  }, [analysis, selectedId, issueEdges]);

  const selectedEdge = connections.find((edge) => edge.id === selectedId);
  const selectedNode = nodes.find(
    (node) => node.id === (selectedEdge?.dst ?? selectedId),
  );
  const outgoingCount = visibleConnections.filter(
    (edge) => edge.src === selectedNode?.id,
  ).length;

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
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape") select(null);
      }}
    >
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
          {visibleConnections.length}/{connections.length} links shown)
        </summary>
        <ul className="mt-2 max-h-[360px] space-y-1 overflow-auto">
          {nodes.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                aria-pressed={selectedId === node.id}
                className="cursor-pointer text-left underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-graph-selection"
                onClick={() => select(node.id)}
              >
                {node.name} — {node.metrics.files.toLocaleString()} files
              </button>
            </li>
          ))}
          {connections.map((edge) => (
            <li key={edge.id}>
              <button
                type="button"
                aria-pressed={selectedId === edge.id}
                disabled={
                  !visibleConnections.some((shown) => shown.id === edge.id)
                }
                className="cursor-pointer text-left underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-graph-selection disabled:cursor-default"
                onClick={() => select(edge.id)}
              >
                {nodes.find((node) => node.id === edge.src)?.name} →{" "}
                {nodes.find((node) => node.id === edge.dst)?.name} —{" "}
                {edge.source_files.toLocaleString()} source files ·{" "}
                {edge.references.toLocaleString()} references
                {issueEdges.has(edge.id) && (
                  <span className="text-graph-issue"> · Selected issue</span>
                )}
              </button>
            </li>
          ))}
          {nodes.length === 0 && (
            <li>No precomputed groups or modules are available.</li>
          )}
        </ul>
      </details>
      <p role="status" className="sr-only">
        {selectedNode
          ? `${selectedNode.name}: ${outgoingCount} displayed outgoing connections highlighted.`
          : "All displayed connections visible."}
      </p>
      <p className="pointer-events-none absolute right-10 top-[155px] z-10 rounded-md bg-[#171b29]/90 px-3 py-2 text-xs text-[#aeb4c8] max-[640px]:right-4 max-[640px]:top-[128px]">
        {nodes.length} {level === "group" ? "groups" : "modules"} · showing{" "}
        {visibleConnections.length} of {connections.length} connections
        {selectedNode && (
          <>
            {" "}
            · {outgoingCount} outgoing from {selectedNode.name}
          </>
        )}
      </p>
      <div className="absolute inset-x-10 bottom-6 flex h-[60px] items-end justify-between border-t border-[#303341] pb-px max-[640px]:inset-x-[18px] max-[640px]:bottom-[18px] max-[640px]:h-[54px]">
        <div className="flex min-w-0 flex-wrap items-center gap-3 text-[15px] text-[#9298ab] max-[640px]:gap-2 max-[640px]:text-[10px]">
          <span className="flex items-center gap-2.5 max-[640px]:gap-1">
            <svg width="64" height="12" viewBox="0 0 64 12" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((step) => (
                <line
                  key={step}
                  x1={step * 13}
                  x2={step * 13 + 11}
                  y1="6"
                  y2="6"
                  stroke="currentColor"
                  strokeWidth={1 + step * 0.875}
                  style={{
                    color: `color-mix(in srgb, var(--color-graph-edge-weak), var(--color-graph-edge-strong) ${step * 25}%)`,
                  }}
                />
              ))}
            </svg>
            Source files: fewer → more
          </span>
          <select
            aria-label="Highlight issue"
            value={selectedIssue?.id ?? ""}
            className="min-w-0 max-w-44 rounded-md border border-[#393d4d] bg-[#232634] p-1 text-xs text-[#d9dceb] focus-visible:outline focus-visible:outline-2 focus-visible:outline-graph-selection"
            onChange={(event) =>
              setSearchParams(
                (previous) => {
                  const next = new URLSearchParams(previous);
                  if (event.target.value) next.set("issue", event.target.value);
                  else next.delete("issue");
                  return next;
                },
                { replace: true },
              )
            }
          >
            <option value="">Highlight issue…</option>
            {analysis.findings.map((finding) => (
              <option key={finding.id} value={finding.id}>
                {finding.title}
              </option>
            ))}
          </select>
          {selectedIssue && (
            <span className="text-xs text-graph-issue" role="status">
              {selectedIssue.type !== "dependency_cycle" ? (
                "This issue has no cited dependency loop."
              ) : evidence.status === "loading" ? (
                "Loading cycle evidence…"
              ) : evidence.status === "error" ? (
                <>
                  Could not load cycle evidence.{" "}
                  <button
                    type="button"
                    onClick={evidence.retry}
                    className="underline"
                  >
                    Retry
                  </button>
                </>
              ) : (
                `Orange dashed: cited loop (${issueEdges.size} arrows)`
              )}
            </span>
          )}
          {selectedNode && (
            <button
              type="button"
              onClick={() => select(null)}
              className="underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-graph-selection"
            >
              Clear selection
            </button>
          )}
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
    </div>
  );
}

export default RepositoryGraph;
