import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { Minus, Plus } from "lucide-react";
import type { Analysis } from "../../../types/analysis";
import type { MapDiff } from "../../../lib/drift-map";
import { DRIFT_LABELS, driftOnMap } from "../../../lib/drift-map";
import type { DriftFile } from "../../../lib/drift-file";
import { dependencyGraph } from "./dependencyGraph";
import { useDependencyGraph } from "./useDependencyGraph";
import { useCycleHighlight } from "./useCycleHighlight";

export default function DriftGraph({ analysis, diff: groupDiff, file }: { analysis: Analysis; diff: MapDiff; file: DriftFile }) {
  const [params, setParams] = useSearchParams();
  const changes = params.get("map") !== "plain";
  const selectedId = params.get("graphSelection");
  const defaultLevel = analysis.nodes.filter((node) => node.level === "group").length < 2 ? "module" : "group";
  const level = params.get("mapLevel") === "group" ? "group" : params.get("mapLevel") === "module" ? "module" : defaultLevel;
  const graph = useMemo(() => dependencyGraph(analysis, level), [analysis, level]);
  const moduleDiff = useMemo(() => driftOnMap(file, analysis, "module").diff, [file, analysis]);
  const diff = level === "group" ? groupDiff : moduleDiff;
  const { selectedIssue, evidence, issueEdges } = useCycleHighlight(analysis, graph.level);
  const update = (key: string, value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const { containerRef, zoom, changeZoom } = useDependencyGraph({
    elements: graph.elements, selectedId, issueEdges, diff: changes ? diff : null,
    active: graph.nodes.length > 0,
    onSelect: (id) => update("graphSelection", id === selectedId ? null : id),
  });
  const names = new Map(graph.nodes.map((node) => [node.id, node.name]));
  return (
    <div className="bg-graph-surface p-6 text-graph-text max-sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={changes} className="size-4 accent-brand" onChange={(event) => update("map", event.target.checked ? null : "plain")} />
          Show drift overlay
        </label>
        {selectedId && <button type="button" className="underline underline-offset-4" onClick={() => update("graphSelection", null)}>Clear selection</button>}
        <label className="flex items-center gap-2">
          Graph level
          <select aria-label="Drift graph level" value={level} className="rounded-lg border border-graph-muted bg-graph-surface p-2 text-graph-text" onChange={(event) => update("mapLevel", event.target.value)}>
            {analysis.nodes.some((node) => node.level === "group") && <option value="group">Groups</option>}
            <option value="module">Modules</option>
          </select>
        </label>
        <label className="flex min-w-0 items-center gap-2">
          Cited cycle
          <select aria-label="Highlight issue" className="min-w-0 max-w-64 rounded-lg border border-graph-muted bg-graph-surface p-2 text-graph-text" value={selectedIssue?.id ?? ""} onChange={(event) => update("issue", event.target.value || null)}>
            <option value="">None</option>
            {analysis.findings.filter((finding) => finding.type === "dependency_cycle").map((finding) => <option key={finding.id} value={finding.id}>{finding.title}</option>)}
          </select>
        </label>
      </div>
      {!graph.nodes.length && <p role="status" className="mt-4 text-sm">No dependency nodes in this snapshot.</p>}
      <div className="relative mt-4 h-128 max-sm:hidden">
        <div ref={containerRef} className="size-full" role="img" aria-label="Dependency graph with drift overlay" />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-graph-muted/30 pt-4 text-xs text-graph-muted">
        <p>Coupling: thin gray → bold white (source files) · ≤2 white links/node</p>
        <div className="flex items-center gap-2" role="group" aria-label="Drift graph zoom">
          <button type="button" className="rounded-lg border p-2" aria-label="Zoom out" onClick={() => changeZoom(1 / 1.15)}><Minus size={16} aria-hidden="true" /></button>
          <span>{zoom}%</span>
          <button type="button" className="rounded-lg border p-2" aria-label="Zoom in" onClick={() => changeZoom(1.15)}><Plus size={16} aria-hidden="true" /></button>
        </div>
      </div>
      {changes && <ul aria-label="Drift graph legend" className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <li className="text-graph-drift-added">Dashed + “New”: a new dependency</li>
        <li className="text-graph-drift-erosion">! Erosion border</li>
        <li className="text-graph-drift-healthy">✓ Improved border</li>
        <li className="text-graph-drift-mixed">± Mixed border</li>
      </ul>}
      <p className="mt-3 text-sm text-graph-issue">Orange dashed: selected issue’s cited loop</p>
      {selectedIssue && <p role="status" className="mt-2 text-sm text-graph-text">
        {evidence.status === "loading" ? "Loading cycle evidence…" : evidence.status === "error" ? <>Could not load cycle evidence. <button type="button" className="underline" onClick={evidence.retry}>Retry</button></> : `${issueEdges.size} cited loop arrows highlighted.`}
      </p>}
      <p className="mt-3 text-xs text-graph-muted">Current snapshot. Removed dependencies are listed in the before/after tables.</p>
      <details className="mt-4 rounded-lg border border-graph-muted/40 p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Drift graph as a list ({graph.nodes.length} {level === "group" ? "groups" : "modules"})</summary>
        <ul className="mt-3 max-h-80 space-y-2 overflow-auto">
          {graph.nodes.map((node) => <li key={node.id}><button type="button" className="text-left underline-offset-4 hover:underline" aria-pressed={selectedId === node.id} onClick={() => update("graphSelection", selectedId === node.id ? null : node.id)}>{node.name}{changes && diff.groups.has(node.id) ? ` · ${DRIFT_LABELS[diff.groups.get(node.id)!]}` : ""}</button></li>)}
          {graph.connections.map((edge) => <li key={edge.id}><button type="button" className="text-left underline-offset-4 hover:underline" aria-pressed={selectedId === edge.id} onClick={() => update("graphSelection", selectedId === edge.id ? null : edge.id)}>{names.get(edge.src)} → {names.get(edge.dst)} · {edge.source_files} source files · {edge.references} references{changes && diff.edges.has(edge.id) ? diff.edges.get(edge.id) === "erosion" ? " · New · cycle" : " · New" : ""}{issueEdges.has(edge.id) ? " · Selected issue" : ""}</button></li>)}
        </ul>
      </details>
    </div>
  );
}
