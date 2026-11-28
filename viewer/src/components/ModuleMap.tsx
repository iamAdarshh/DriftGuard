import { useId, useMemo, type RefObject } from "react";
import type { Edge, Node } from "../types/analysis";
import { arrowPath, BOX_H, BOX_W, splitGroupName } from "../lib/map";
import {
  coupledLayout,
  couplingStrength,
  edgeAppearance,
} from "../lib/coupling";
import { cn, formatLines } from "../lib/utils";
import { MapViewport } from "./MapViewport";

type Props = {
  groups: Node[];
  edges: Edge[];
  /** arrows with fewer source files stay in the list only */
  threshold: number;
  selected: string | null;
  onSelect: (id: string | null) => void;
  label: string;
  viewportRef?: RefObject<HTMLDivElement | null>;
  /** drift diff mode: marks per group edge id and per group id */
  diff?: MapDiff;
  /** Edge ids supported by the selected finding; orange never changes width. */
  issueEdges?: ReadonlySet<string>;
};

/** "added": a new arrow; "erosion": a new arrow inside a cycle. */
export type EdgeMark = "added" | "erosion";
/** Net drift of a group's code: more erosions, more improvements, or both. */
export type GroupMark = "erosion" | "healthy" | "mixed";
export type MapDiff = {
  edges: Map<string, EdgeMark>;
  groups: Map<string, GroupMark>;
};

const GROUP_MARK = {
  erosion: {
    text: "! erosion",
    fill: "fill-erosion",
    stroke: "stroke-erosion",
  },
  healthy: {
    text: "✓ improved",
    fill: "fill-healthy",
    stroke: "stroke-healthy",
  },
  mixed: {
    text: "± mixed",
    fill: "fill-neutral",
    stroke: "stroke-border-strong",
  },
} as const;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Weighted fCoSE map, starting from the analyzer's precomputed positions. */
export function ModuleMap({
  groups,
  edges,
  threshold,
  selected,
  onSelect,
  label,
  viewportRef,
  diff,
  issueEdges,
}: Props) {
  const markerPrefix = useId().replace(/:/g, "");
  const placed = useMemo(() => coupledLayout(groups, edges), [groups, edges]);
  const at = useMemo(
    () => new Map(placed.boxes.map((b) => [b.id, b])),
    [placed],
  );
  const shown = useMemo(
    () =>
      edges.filter(
        (e) =>
          (e.source_files >= threshold || issueEdges?.has(e.id)) &&
          at.has(e.src) &&
          at.has(e.dst),
      ),
    [edges, threshold, at, issueEdges],
  );
  const pairs = useMemo(
    () => new Set(shown.map((e) => `${e.src}>${e.dst}`)),
    [shown],
  );
  const weights = useMemo(() => edges.map((e) => e.source_files), [edges]);
  const linked = useMemo(() => {
    if (!selected) return null;
    const ids = new Set([selected]);
    for (const e of shown) {
      if (e.src === selected) ids.add(e.dst);
      if (e.dst === selected) ids.add(e.src);
    }
    return ids;
  }, [selected, shown]);

  if (placed.boxes.length === 0) return null;
  const graph = (
    <svg
      role="group"
      aria-label={label}
      viewBox={`0 0 ${placed.width} ${placed.height}`}
      className="mx-auto block h-auto"
      style={
        viewportRef
          ? { width: "100%" }
          : { width: `min(100%, ${placed.width}px)` }
      }
      onClick={(e) => {
        if (e.target === e.currentTarget) onSelect(null);
      }}
    >
      <defs>
        {shown.map((e, i) => (
          <marker
            key={e.id}
            id={`${markerPrefix}-arrow-${i}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="9"
            markerHeight="9"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path
              d="M0 0 10 5 0 10z"
              style={{
                fill: edgeAppearance(
                  couplingStrength(e.source_files, weights),
                  !!issueEdges?.has(e.id) ||
                    diff?.edges.get(e.id) === "erosion",
                ).color,
              }}
            />
          </marker>
        ))}
      </defs>

      <g>
        {shown.map((e, i) => {
          const on =
            selected !== null && (e.src === selected || e.dst === selected);
          const dim = selected !== null && !on;
          const offset = pairs.has(`${e.dst}>${e.src}`) ? 5 : 0;
          const mark = diff?.edges.get(e.id);
          const issue = !!issueEdges?.has(e.id);
          const appearance = edgeAppearance(
            couplingStrength(e.source_files, weights),
            issue || mark === "erosion",
          );
          return (
            <path
              key={e.id}
              data-edge-id={e.id}
              data-issue={issue || undefined}
              d={arrowPath(
                at.get(e.src)!,
                at.get(e.dst)!,
                offset,
                at.get(e.src)!.x + BOX_W / 2 < placed.width / 2 ? -1 : 1,
              )}
              fill="none"
              strokeWidth={appearance.width}
              markerEnd={`url(#${markerPrefix}-arrow-${i})`}
              strokeDasharray={mark || issue ? "6 4" : undefined}
              style={{
                stroke: appearance.color,
                opacity: issue
                  ? 1
                  : dim
                    ? 0.12
                    : on || mark
                      ? 1
                      : diff
                        ? 0.25
                        : 1,
                transition:
                  "stroke-opacity var(--duration-fast) var(--ease-out)",
              }}
            >
              <title>{`${e.src.replace("group:", "")} uses ${e.dst.replace("group:", "")}: ${e.source_files} source files, ${e.references} references${issue ? " (selected issue)" : ""}${mark === "erosion" ? " (new since March 2025, inside a cycle)" : mark ? " (new since March 2025)" : ""}`}</title>
            </path>
          );
        })}
      </g>

      {groups.map((g) => {
        const b = at.get(g.id);
        if (!b) return null;
        const [prefix, rest] = splitGroupName(g.name);
        const isSelected = g.id === selected;
        const dim = linked !== null && !linked.has(g.id);
        const gm = diff?.groups.get(g.id);
        const toggle = () => onSelect(isSelected ? null : g.id);
        return (
          <g
            key={g.id}
            role="button"
            tabIndex={0}
            aria-pressed={isSelected}
            aria-label={`${g.name}: ${g.metrics.lines} lines, ${g.metrics.commits} commits${gm ? `, ${GROUP_MARK[gm].text.slice(2)} since March 2025` : ""}`}
            className={cn(
              "group cursor-pointer outline-none",
              dim && "opacity-40",
            )}
            onClick={toggle}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggle();
              }
            }}
          >
            <rect
              x={b.x}
              y={b.y}
              width={BOX_W}
              height={BOX_H}
              rx="6"
              className={cn(
                "transition-colors duration-(--duration-fast) group-hover:stroke-accent group-focus-visible:stroke-accent group-focus-visible:stroke-2",
                isSelected
                  ? "fill-accent-soft stroke-accent stroke-2"
                  : gm
                    ? `fill-surface stroke-2 ${GROUP_MARK[gm].stroke}`
                    : "fill-surface stroke-border-strong stroke-1",
              )}
            />
            {gm && (
              <text
                x={b.x + BOX_W}
                y={b.y - 5}
                textAnchor="end"
                className={cn("text-xs font-semibold", GROUP_MARK[gm].fill)}
              >
                {GROUP_MARK[gm].text}
              </text>
            )}
            {prefix && (
              <text x={b.x + 10} y={b.y + 16} className="fill-text-2 text-xs">
                {clip(prefix, 26)}
              </text>
            )}
            <text
              x={b.x + 10}
              y={b.y + (prefix ? 31 : 24)}
              className="fill-text text-xs font-semibold"
            >
              {clip(rest, 26)}
            </text>
            <text
              x={b.x + 10}
              y={b.y + BOX_H - 9}
              className="fill-text-2 font-mono text-xs"
            >
              {formatLines(g.metrics.lines)} lines · {g.metrics.commits} commits
            </text>
          </g>
        );
      })}
    </svg>
  );
  return viewportRef ? (
    <MapViewport
      viewportRef={viewportRef}
      width={placed.width}
      height={placed.height}
    >
      {graph}
    </MapViewport>
  ) : (
    graph
  );
}
