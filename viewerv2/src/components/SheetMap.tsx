import {
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  NodeToolbar,
  Position,
  ReactFlow,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { CircleCheck, Flame, TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { CAMERA_MS, fmt, gname, groupMap, since } from "../lib/format";
import { buildGraph, layout, type Layout, type MapEdge, type MapNode, type Model } from "../lib/graph";
import type { Repo } from "../lib/types";

interface Badge {
  k: string;
  cls: string;
  title: string;
}
interface SheetData extends Record<string, unknown> {
  n: MapNode;
  hubIn?: number;
  hot?: number;
  badges: Badge[];
  delta: { pct: number } | { isNew: true } | null;
  picked: boolean;
  pulse: boolean;
  /** Show the detail card beside the box (hovered). */
  card: boolean;
  /** Overview and drift maps can drill in; the finding page's mini map can't. */
  canOpen: boolean;
  /** "March 2025", from the corpus cutoff, for drift wording in the card. */
  when: string;
  /** Which side of the box the hover card opens on, so the map's edge never clips it. */
  side: "left" | "right";
}
type SheetNode = Node<SheetData, "sheet">;
type LaneNode = Node<{ lane: string; w: number }, "lane">;
interface EdgeData extends Record<string, unknown> {
  showLabel: boolean;
  text: string;
  fault: boolean;
}
type DGEdge = Edge<EdgeData, "dg">;

/** Growth in lines, readable at any size: "+44% lines", "2.2× lines", "57× lines", "new". */
function growth(delta: { pct: number } | { isNew: true }): string {
  if ("isNew" in delta) return "new";
  if (delta.pct < 100) return `${delta.pct >= 0 ? "+" : ""}${delta.pct}% lines`;
  const x = 1 + delta.pct / 100;
  return `${x < 10 ? x.toFixed(1) : Math.round(x)}× lines`;
}

/** A box carries only its name, its code and the hotspot count; box size already encodes lines.
    Lines, files and arrows-in move to a card beside the box on hover, so the box never grows over its neighbours. */
function SheetBox({ data }: NodeProps<SheetNode>) {
  const { n, hubIn, hot, badges, delta, picked, pulse, card, canOpen, when, side } = data;
  const isExt = n.kind === "ext";
  const body = n.m ?? n.g;
  const label = isExt ? gname(n.g) : n.m ? n.m.name : gname(n.g);
  const drift = badges.filter((b) => b.cls === "ero" || b.cls === "imp").map((b) => b.title);
  const summary = `${label}: ${fmt(body.lines)} lines, ${fmt(body.files)} files${hot ? `, ${hot} hotspots` : ""}${hubIn ? `, ${fmt(hubIn)} files point in` : ""}${drift.length ? `, ${drift.join(", ")}` : ""}${delta ? `, ${growth(delta)} since ${when}` : ""}`;
  return (
    <div
      className={`gnode ${isExt ? "ext" : ""} ${picked ? "picked" : ""} ${pulse ? "pulse" : ""} ${delta && "isNew" in delta ? "new" : ""}`}
      style={{ background: isExt ? undefined : n.g.tint }}
      role="group"
      aria-label={summary}
    >
      <Handle type="target" position={Position.Left} className="hd" />
      {badges.length > 0 && (
        <div className="badges">
          {badges.map((b) => (
            <span className={`badge ${b.cls}`} key={b.k + b.cls} title={b.title}>
              {/* Erosion and improvement carry a glyph, so status never rests on colour alone. */}
              {b.cls === "ero" && <TriangleAlert size={14} aria-hidden="true" />}
              {b.cls === "imp" && <CircleCheck size={14} aria-hidden="true" />}
              {b.k}
            </span>
          ))}
        </div>
      )}
      {!isExt && (
        <span className="code" aria-hidden="true">
          {n.g.code}
        </span>
      )}
      <div className="name">{label}</div>
      <div className="foot" aria-hidden="true">
        {hot ? (
          <span className="hot">
            <Flame size={18} aria-hidden="true" />
            {hot}
          </span>
        ) : null}
        {delta && <span>{growth(delta)}</span>}
      </div>
      <Handle type="source" position={Position.Right} className="hd" />
      <NodeToolbar
        isVisible={card}
        position={side === "left" ? Position.Left : Position.Right}
        offset={12}
        className="ncard"
        aria-hidden="true"
      >
        <b>{label}</b>
        <span className="mono">
          {fmt(body.lines)} lines · {fmt(body.files)} files
        </span>
        {hot ? <span>{hot} hotspots</span> : null}
        {hubIn ? <span>← {fmt(hubIn)} files point in</span> : null}
        {drift.map((t) => (
          <span key={t}>{t}</span>
        ))}
        {delta && (
          <span>
            {"isNew" in delta ? "New" : growth(delta)} since {when}
          </span>
        )}
        {canOpen && !isExt && (
          <span className="meta">Click for details{n.kind === "group" ? " · double-click to open" : ""}</span>
        )}
      </NodeToolbar>
    </div>
  );
}

function LaneLabel({ data }: NodeProps<LaneNode>) {
  return (
    <div className="lane-label" style={{ width: data.w }}>
      {data.lane}
    </div>
  );
}

function DgEdge(p: EdgeProps<DGEdge>) {
  const [path, lx, ly] = getSmoothStepPath({ ...p, borderRadius: 14, offset: 20 });
  return (
    <>
      <BaseEdge id={p.id} path={path} markerEnd={p.markerEnd} markerStart={p.markerStart} style={p.style} />
      {p.data?.showLabel && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label ${p.data.fault ? "fault" : ""}`}
            style={{ transform: `translate(-50%,-50%) translate(${lx}px,${ly}px)` }}
          >
            {p.data.text}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { sheet: SheetBox, lane: LaneLabel };
const edgeTypes = { dg: DgEdge };

export interface SheetMapProps {
  repo: Repo;
  drill?: string | null;
  ego?: string[];
  threshold: number;
  hideHub: boolean;
  diff?: boolean;
  selected?: string | null;
  focus?: string[] | null;
  pulseKey?: number;
  list?: boolean;
  compact?: boolean;
  onSelect?: (id: string | null) => void;
  onDrill?: (id: string) => void;
  /** Largest zoom when focusing picked groups (lower keeps more neighbours in view). */
  focusZoom?: number;
  /** Show "click for details" in the hover card; off where boxes don't open anything. */
  cardHint?: boolean;
}

export function SheetMap(props: SheetMapProps) {
  const {
    repo,
    drill,
    ego,
    threshold,
    hideHub,
    diff,
    selected,
    focus,
    pulseKey,
    list,
    compact,
    onSelect,
    onDrill,
    focusZoom = 1.2,
    cardHint = true,
  } = props;
  const focused = useRef(false);
  const [state, setState] = useState<(Model & Layout) | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const rf = useReactFlow();
  const built = useMemo(
    () => buildGraph(repo, { drill, ego, threshold, hideHub }),
    [repo, drill, ego, threshold, hideHub],
  );

  useEffect(() => {
    let live = true;
    void layout(built).then((l) => live && setState({ ...built, ...l }));
    return () => {
      live = false;
    };
  }, [built]);

  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => void rf.fitView({ padding: 0.08, duration: CAMERA_MS }), 40);
    return () => clearTimeout(t);
  }, [state, rf]);

  useEffect(() => {
    if (!state) return;
    if (!focus?.length) {
      // Focus cleared: zoom back out to the whole map.
      if (focused.current) void rf.fitView({ padding: 0.08, duration: CAMERA_MS });
      focused.current = false;
      return;
    }
    const ids = state.nodes.filter((n) => focus.includes(n.id)).map((n) => ({ id: n.id }));
    if (ids.length) {
      focused.current = true;
      void rf.fitView({ nodes: ids, padding: ids.length > 3 ? 0.2 : 0.7, duration: CAMERA_MS, maxZoom: focusZoom });
    }
    // pulseKey is the trigger: re-run when the same focus is requested again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pulseKey, state, focus?.length]);

  const hotBy = useMemo(() => {
    const c: Record<string, number> = {};
    for (const h of repo.hotspots) if (h.group) c[h.group] = (c[h.group] ?? 0) + 1;
    return c;
  }, [repo]);
  const pre = useMemo(() => Object.fromEntries((repo.pre?.groups ?? []).map((g) => [g.id, g])), [repo]);
  const diffEdges = useMemo(() => {
    const m: Record<string, { a: number; r: number; c: number }> = {};
    for (const [s, d, a, r, c] of repo.drift?.groupArrows ?? []) m[`${s}|${d}`] = { a, r, c };
    return m;
  }, [repo]);
  const preEdge = useMemo(() => new Set((repo.pre?.groupEdges ?? []).map(([s, d]) => `${s}|${d}`)), [repo]);

  if (!state)
    return (
      <div className="map-loading" role="status">
        Laying out {drill ? "modules" : "groups"}…
      </div>
    );
  if (list) return <MapList repo={repo} model={state} onSelect={onSelect} />;

  const active = hover ?? selected ?? null;
  const near = new Set<string>();
  if (active) {
    near.add(active);
    for (const e of state.edges) {
      if (e.s === active) near.add(e.d);
      if (e.d === active) near.add(e.s);
    }
  }
  const focusSet = new Set(focus ?? []);
  const xs = state.nodes.map((n) => (state.pos[n.id]?.x ?? 0) + n.w / 2);
  const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const maxF = Math.max(...state.edges.filter((e) => !e.hub).map((e) => e.f), 1);

  const nodes: (SheetNode | LaneNode)[] = state.nodes.map((n) => {
    const badges: Badge[] = [];
    let delta: SheetData["delta"] = null;
    if (!diff && n.kind === "group")
      for (const t of repo.top)
        if (t.groups.includes(n.id))
          badges.push({ k: String(t.rank), cls: t.type === "project_rule" ? "rule" : "", title: `Finding ${t.rank}` });
    if (diff && n.kind === "group") {
      const c = repo.drift?.groupCounts[n.id];
      if (c?.erosion)
        badges.push({
          k: String(c.erosion),
          cls: "ero",
          title: `${c.erosion} ${c.erosion === 1 ? "erosion" : "erosions"}`,
        });
      if (c?.improvement)
        badges.push({
          k: String(c.improvement),
          cls: "imp",
          title: `${c.improvement} ${c.improvement === 1 ? "improvement" : "improvements"}`,
        });
      const b = pre[n.id];
      delta = b ? { pct: Math.round(((n.g.lines - b.lines) / Math.max(b.lines, 1)) * 100) } : { isNew: true };
    }
    // Hover wins over a picked focus, so the box under the pointer is never greyed out.
    const dim = active ? !near.has(n.id) : focusSet.size > 0 && !focusSet.has(n.id);
    return {
      id: n.id,
      type: "sheet",
      position: state.pos[n.id],
      width: n.w,
      height: n.h,
      className: dim ? "dim" : "",
      data: {
        n,
        hubIn: state.hubIn[n.id],
        hot: n.kind === "group" && !diff ? hotBy[n.id] : undefined,
        badges,
        delta,
        picked: selected === n.id,
        pulse: focusSet.has(n.id) && !!pulseKey,
        card: hover === n.id,
        canOpen: !compact && cardHint,
        when: since(repo) ?? "the baseline",
        side: (state.pos[n.id]?.x ?? 0) + n.w / 2 > midX ? "left" : "right",
      },
    };
  });
  for (const l of state.lanes)
    nodes.push({
      id: `lane:${l.lane}`,
      type: "lane",
      position: { x: l.x, y: l.y },
      data: { lane: l.lane, w: l.w },
      draggable: false,
      selectable: false,
      focusable: false,
    });

  const edges: DGEdge[] = state.edges.map((e: MapEdge, i) => {
    const on = !!active && (e.s === active || e.d === active);
    const dd = diff ? diffEdges[`${e.s}|${e.d}`] : undefined;
    const isNew = !!diff && !preEdge.has(`${e.s}|${e.d}`);
    const red = diff ? (dd?.c ?? 0) > 0 : !!e.fault;
    const w = e.hub ? 1.4 : 1.2 + (3.4 * Math.log10(1 + e.f)) / Math.log10(1 + maxF);
    const color = red ? "var(--fault)" : on ? "var(--ink)" : e.hub ? "var(--hub)" : "var(--edge)";
    let text = e.back ? `${fmt(e.f)} → · ← ${fmt(e.back)} files` : `${fmt(e.f)} files`;
    if (dd)
      text = `${dd.a ? `+${dd.a}` : ""}${dd.a && dd.r ? " / " : ""}${dd.r ? `−${dd.r}` : ""} arrows${dd.c ? ` · ${dd.c} into a cycle` : ""}`;
    const marker = { type: MarkerType.ArrowClosed, color, width: 16, height: 16 };
    return {
      id: `e${i}`,
      source: e.s,
      target: e.d,
      type: "dg",
      className: active && !on ? "dim" : "",
      markerEnd: marker,
      markerStart: e.back ? { ...marker, orient: "auto-start-reverse" } : undefined,
      style: { stroke: color, strokeWidth: on ? w + 1 : w, strokeDasharray: isNew || e.hub ? "7 5" : undefined },
      data: { showLabel: on || !!ego, text, fault: red },
    };
  });

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      minZoom={0.15}
      maxZoom={2.2}
      nodesDraggable={!compact}
      nodesConnectable={false}
      onNodeMouseEnter={(_, n) => n.type === "sheet" && setHover(n.id)}
      onNodeMouseLeave={() => setHover(null)}
      onNodeClick={(_, n) => n.type === "sheet" && onSelect?.(n.id)}
      onNodeDoubleClick={(_, n) => n.type === "sheet" && (n.data as SheetData).n.kind === "group" && onDrill?.(n.id)}
      onPaneClick={() => onSelect?.(null)}
      proOptions={{ hideAttribution: true }}
      zoomOnDoubleClick={false}
    >
      {!compact && <Controls showInteractive={false} position="bottom-right" />}
    </ReactFlow>
  );
}

function MapList({ repo, model, onSelect }: { repo: Repo; model: Model; onSelect?: (id: string | null) => void }) {
  const G = groupMap(repo);
  const name = (id: string) => {
    const n = model.nodes.find((x) => x.id === id);
    return n?.m ? n.m.name : G[id] ? gname(G[id]) : id;
  };
  const rows = [...model.edges].sort((a, b) => b.f - a.f);
  return (
    <div className="maplist">
      <table>
        <caption>
          Same data as the map: {model.nodes.length} boxes and {model.edges.length} arrows.
        </caption>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col" className="num">
              Files
            </th>
            <th scope="col">Cycle</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e, i) => (
            <Fragment key={i}>
              <tr>
                <td>
                  <button className="link" onClick={() => onSelect?.(e.s)}>
                    {name(e.s)}
                  </button>
                </td>
                <td>{name(e.d)}</td>
                <td className="num mono">
                  {fmt(e.f)}
                  {e.back ? ` / ${fmt(e.back)} back` : ""}
                </td>
                <td>
                  {e.fault ? (
                    <span className="cls erosion">
                      <TriangleAlert size={13} aria-hidden="true" />
                      both ways
                    </span>
                  ) : e.hub ? (
                    "into core"
                  ) : (
                    "–"
                  )}
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
