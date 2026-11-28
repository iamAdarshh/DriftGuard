import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { Minus, Plus } from "lucide-react";
import type { Analysis } from "../../../types/analysis";
import { dependencyGraph, MAX_VISIBLE_EDGES } from "../../shared/graph/dependencyGraph";
import { useCycleHighlight } from "../../shared/graph/useCycleHighlight";
import { useDependencyGraph } from "../../shared/graph/useDependencyGraph";

function RepositoryGraph({ analysis }: { analysis: Analysis }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("graphSelection");
  const { elements, nodes, connections, level } = useMemo(
    () => dependencyGraph(analysis, analysis.nodes.some((node) => node.level === "group") ? "group" : "module"),
    [analysis],
  );
  const { selectedIssue, evidence, issueEdges } = useCycleHighlight(analysis, level);
  const visibleConnections = connections.filter(
    (edge, index) => index < MAX_VISIBLE_EDGES || issueEdges.has(edge.id) || edge.id === selectedId,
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
  const { containerRef, zoom, changeZoom } = useDependencyGraph({ elements, selectedId, onSelect: select, issueEdges });

  const selectedEdge = connections.find((edge) => edge.id === selectedId);
  const selectedNode = nodes.find(
    (node) => node.id === (selectedEdge?.dst ?? selectedId),
  );
  const outgoingCount = visibleConnections.filter(
    (edge) => edge.src === selectedNode?.id,
  ).length;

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
          role="img"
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
          <span title="White is reserved for edges among the two strongest incoming/outgoing connections at both endpoints." className="flex items-center gap-2.5 max-[640px]:gap-1">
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
                    color: step === 4
                      ? "var(--color-graph-edge-strong)"
                      : `color-mix(in srgb, var(--color-graph-edge-weak), var(--color-graph-edge-strong) ${step * 15}%)`,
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
