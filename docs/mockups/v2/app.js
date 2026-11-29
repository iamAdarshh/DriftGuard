// DriftGuard v2 mockup. Static, no build step: React + React Flow + ELK from esm.sh, data from data.js.
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import htm from "htm";
import {
  ReactFlow, ReactFlowProvider, Controls, Handle, Position, BaseEdge, EdgeLabelRenderer,
  getSmoothStepPath, MarkerType, useReactFlow,
} from "@xyflow/react";
import ELK from "elkjs";
import {
  ArrowRight, Search, Copy, Check, TriangleAlert, CircleCheck, Minus, ChevronRight, List,
  Network, Maximize2, Printer, MessageSquareText, GitCommitHorizontal, FileCode2, Layers, Gauge, ArrowLeft,
} from "lucide-react";

const html = htm.bind(React.createElement);
const DATA = window.DG;
const elk = new ELK();
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const CAM = reduced ? 0 : 350;

// ---------- formatting ----------
const fmt = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 }));
const pct = (p) => (p == null ? null : `${(p * 100).toFixed(p >= 0.995 ? 1 : 0)}th percentile`);
const short = (s) => s.slice(0, 7);
const REPO_NAME = { artemis: "Artemis", keycloak: "Keycloak", n8n: "n8n" };
const TYPE = {
  hotspot: "Maintenance hotspot", oversized_component: "Oversized component",
  dependency_cycle: "Dependency cycle", project_rule: "Project rule breach",
};
const LABEL = {
  maintenance_hypothesis: "Maintenance hypothesis", structural_observation: "Structural observation",
  project_rule_violated: "Project rule violated",
};
const DIM = { structure: "Structure", change_risk: "Change risk" };
const FACT = {
  method_branches: "Branches in its busiest method", qualifying_commits: "Commits touching the file, last 12 months",
  file_churn: "Lines changed, last 12 months", loc: "Lines of code", incoming_references: "References from other modules",
  forbidden_uses: "Forbidden imports on this line", in_maintainer_baseline: "Listed in the maintainers' baseline",
  module_count: "Modules in the cycle", outside_modules: "Modules outside the cycle", type_only_hops: "Type-only hops",
  witness_file_commits: "Commits touching the cycle's witness files",
};
const TACTIC = {
  restrict_dependencies: "Restrict dependencies", split_module: "Split module", increase_cohesion: "Increase semantic coherence",
  use_an_intermediary: "Use an intermediary", abstract_common_services: "Abstract common services",
};
const factName = (n) => FACT[n] || n.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const repoBy = (id) => DATA.find((r) => r.id === id);
const groupMap = (repo) => Object.fromEntries(repo.groups.map((g) => [g.id, g]));
const modGroup = (repo) => {
  const m = {};
  for (const g of repo.groups) for (const x of g.modules) m[x.id] = g.id;
  return m;
};
const gname = (g) => (g.lane ? `${g.name} (${g.lane})` : g.name);
const verdictOf = (repo, dim) => repo.drift?.verdicts.find((v) => v.dimension === dim)?.verdict ?? "unchanged";

function sentence(repo) {
  const s = verdictOf(repo, "structure"), c = verdictOf(repo, "change_risk"), n = REPO_NAME[repo.id];
  if (s === "worse" && c === "worse") return html`${n} got <em>worse on structure and on change risk</em> since March 2025.`;
  if (c === "worse") return html`${n} got <em>riskier to change</em> since March 2025. Structure held.`;
  if (s === "worse") return html`${n}'s <em>structure eroded</em> since March 2025. Change risk held.`;
  if (s === "better" || c === "better") return html`${n} <span class="good">improved</span> since March 2025.`;
  return html`${n} held steady since March 2025 on structure and change risk.`;
}

function Verdict({ v, dim }) {
  const Icon = v === "worse" ? TriangleAlert : v === "better" ? CircleCheck : Minus;
  const word = { worse: "worse", better: "better", unchanged: "unchanged", mixed: "mixed" }[v];
  return html`<span class=${`verdict ${v}`}><${Icon} size=${14} aria-hidden="true" />${DIM[dim]}: ${word}</span>`;
}

function factLine(t) {
  const f = Object.fromEntries(t.facts.map((x) => [x.name, x.value]));
  if (t.type === "hotspot") return `${fmt(f.qualifying_commits)} commits · ${fmt(f.method_branches)}-branch method`;
  if (t.type === "oversized_component") return `${fmt(f.loc)} lines · ${fmt(f.incoming_references)} references in`;
  if (t.type === "dependency_cycle") return `${fmt(f.module_count)} modules · ${fmt(f.witness_file_commits)} commits on witness files`;
  if (t.type === "project_rule") return `${fmt(f.forbidden_uses)} forbidden imports${f.in_maintainer_baseline ? " · in maintainers' baseline" : ""}`;
  return "";
}
const fixTitle = (t) => (t.type === "dependency_cycle" ? `Cycle through ${t.cycleSize} modules` : t.node || t.title);

// ---------- routing ----------
function parse() {
  const [path, q] = location.hash.replace(/^#\/?/, "").split("?");
  const p = path.split("/").filter(Boolean);
  return { repo: p[0] || null, view: p[1] || (p[0] ? "overview" : "repos"), arg: p[2], q: new URLSearchParams(q || "") };
}
function go(hash) {
  const run = () => { location.hash = hash; };
  if (document.startViewTransition && !reduced) document.startViewTransition(run); else run();
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg; el.classList.add("on");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("on"), 1800);
}
function copyLink() { navigator.clipboard?.writeText(location.href); toast("Link copied"); }

// ---------- graph model ----------
function hubsOf(repo) {
  const into = {}; let total = 0;
  for (const [s, d, f] of repo.groupEdges) if (s !== d) { into[d] = (into[d] || 0) + f; total += f; }
  return new Set(Object.entries(into).filter(([, v]) => v / total > 0.2).map(([k]) => k));
}

function defaultThreshold(repo) {
  const fs = repo.groupEdges.filter(([s, d]) => s !== d).map((e) => e[2]).sort((a, b) => b - a);
  return Math.max(1, fs[Math.min(fs.length - 1, 22)] || 1);
}

function buildGraph(repo, { drill, threshold, hideHub, only, diff, ego }) {
  if (ego) {
    const G = groupMap(repo), set = new Set(ego);
    const es = repo.groupEdges.filter(([s, d]) => s !== d && (set.has(s) || set.has(d))).sort((a, b) => b[2] - a[2]).slice(0, ego.length > 3 ? 10 : 7);
    const ids = new Set([...ego, ...es.flatMap(([s, d]) => [s, d])]);
    const max = Math.max(...repo.groups.map((g) => g.lines));
    const nodes = [...ids].filter((id) => G[id]).map((id) => {
      const g = G[id], k = Math.sqrt(g.lines / max);
      return { id, kind: set.has(id) ? "group" : "ext", g, lane: "shared", w: Math.round(230 + 80 * k), h: Math.round(90 + 24 * k) };
    });
    const pairs = new Set(es.map(([s, d]) => `${s}|${d}`));
    const edges = es.map(([s, d, f]) => ({ s, d, f, fault: pairs.has(`${d}|${s}`) }));
    return { nodes, edges, hubIn: {}, hidden: 0, shown: edges.length, hubs: new Set() };
  }
  const G = groupMap(repo), MG = modGroup(repo);
  const nodes = [], edges = [], hubIn = {};
  if (!drill) {
    const hubs = hideHub ? hubsOf(repo) : new Set();
    const totalLines = repo.groups.reduce((a, g) => a + g.lines, 0);
    const ids = repo.groups.filter((g) => (!only || only.has(g.id)) && g.lines / totalLines >= 0.015).map((g) => g.id);
    const max = Math.max(...repo.groups.map((g) => g.lines));
    for (const id of ids) {
      const g = G[id], k = Math.sqrt(g.lines / max);
      nodes.push({ id, kind: "group", g, lane: g.lane || "shared", w: Math.round(230 + 170 * k), h: Math.round(96 + 56 * k) });
    }
    const keep = new Set(ids), pairs = new Set();
    let hidden = 0, shown = 0;
    for (const [s, d, f] of repo.groupEdges) {
      if (s === d || !keep.has(s) || !keep.has(d)) continue;
      if (hubs.has(d) && G[s].lane === G[d].lane) { hubIn[d] = (hubIn[d] || 0) + f; edges.push({ s, d, f, hub: true }); continue; }
      if (f < threshold) { hidden++; continue; }
      shown++; pairs.add(`${s}|${d}`);
      edges.push({ s, d, f });
    }
    // A pair drawn in both directions is one two-headed "fault" edge, so cycles read at a glance.
    const merged = [];
    for (const e of edges) {
      if (e.hub) { merged.push(e); continue; }
      const back = edges.find((x) => !x.hub && x.s === e.d && x.d === e.s);
      if (!back) { merged.push(e); continue; }
      if (e.f >= back.f && !(e.f === back.f && e.s > e.d)) merged.push({ ...e, fault: true, back: back.f });
    }
    const small = repo.groups.filter((g) => !ids.includes(g.id) && (!only || only.has(g.id))).length;
    return { nodes, edges: merged, hubIn, hidden, shown: merged.filter((e) => !e.hub).length, hubs, small };
  }
  // Drill into one group: its modules, plus neighbouring groups as dashed boxes.
  const g = G[drill], mods = new Set(g.modules.map((m) => m.id));
  const max = Math.max(...g.modules.map((m) => m.lines), 1);
  for (const m of g.modules) {
    const k = Math.sqrt(m.lines / max);
    nodes.push({ id: m.id, kind: "module", m, g, lane: "shared", w: Math.round(220 + 120 * k), h: Math.round(88 + 30 * k) });
  }
  const agg = {}; let hidden = 0;
  const t = Math.max(1, Math.round(threshold / 4));
  for (const [s, d, f] of repo.moduleEdges) {
    const si = mods.has(s), di = mods.has(d);
    if (si && di) { if (f >= t) edges.push({ s, d, f }); else hidden++; }
    else if (si && MG[d]) { const k = `${s}|${MG[d]}`; agg[k] = (agg[k] || 0) + f; }
    else if (di && MG[s]) { const k = `${MG[s]}|${d}`; agg[k] = (agg[k] || 0) + f; }
  }
  const ext = new Set();
  for (const [k, f] of Object.entries(agg)) {
    const [s, d] = k.split("|");
    if (f < t * 3) { hidden++; continue; }
    edges.push({ s, d, f, ext: true }); ext.add(mods.has(s) ? d : s);
  }
  for (const id of ext) nodes.push({ id, kind: "ext", g: G[id], lane: "shared", w: 220, h: 64 });
  const pairs = new Set(edges.map((e) => `${e.s}|${e.d}`));
  for (const e of edges) e.fault = pairs.has(`${e.d}|${e.s}`);
  return { nodes, edges, hubIn, hidden, shown: edges.length, hubs: new Set() };
}

async function layout(model) {
  const lanes = [...new Set(model.nodes.map((n) => n.lane))].sort((a, b) => (a === "shared") - (b === "shared") || a.localeCompare(b));
  const pos = {}; let x0 = 0; const laneBoxes = [];
  for (const lane of lanes) {
    const ns = model.nodes.filter((n) => n.lane === lane), ids = new Set(ns.map((n) => n.id));
    const res = await elk.layout({
      id: "root",
      layoutOptions: {
        "elk.algorithm": "layered", "elk.direction": "DOWN", "elk.edgeRouting": "ORTHOGONAL",
        "elk.layered.spacing.nodeNodeBetweenLayers": "80", "elk.spacing.nodeNode": "40",
        "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF", "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        "elk.separateConnectedComponents": "true", "elk.spacing.componentComponent": "40",
      },
      children: ns.map((n) => ({ id: n.id, width: n.w, height: n.h })),
      edges: model.edges.filter((e) => ids.has(e.s) && ids.has(e.d)).map((e, i) => ({ id: `e${i}`, sources: [e.s], targets: [e.d] })),
    });
    for (const c of res.children) pos[c.id] = { x: c.x + x0, y: c.y + 64 };
    laneBoxes.push({ lane, x: x0, w: res.width });
    x0 += res.width + 110;
  }
  return { pos, laneBoxes: lanes.length > 1 ? laneBoxes : [] };
}

// ---------- React Flow parts ----------
function GroupNode({ data }) {
  const { n, hubIn, badges, delta, picked, pulse } = data;
  const g = n.g, isMod = n.kind === "module", isExt = n.kind === "ext";
  const body = isMod ? n.m : g;
  const label = isMod ? body.name : gname(g);
  return html`<div class=${`gnode ${isExt ? "ext" : ""} ${picked ? "picked" : ""} ${pulse ? "pulse" : ""} ${delta?.isNew ? "new" : ""}`}
      style=${{ background: isExt ? undefined : g.tint }} role="group"
      aria-label=${`${label}: ${fmt(body.lines)} lines, ${fmt(body.files)} files${hubIn ? `, ${fmt(hubIn)} files point in` : ""}`}>
    <${Handle} type="target" position=${Position.Top} style=${{ opacity: 0 }} />
    ${badges?.length ? html`<div class="badges">${badges.map((b) => html`<span class=${`badge ${b.cls || ""}`} key=${b.k} title=${b.title}>${b.k}</span>`)}</div>` : null}
    ${!isExt && html`<span class="code" aria-hidden="true">${g.code}</span>`}
    <div class="name">${isExt ? `${gname(g)} →` : label}</div>
    ${!isExt && html`<div class="m">${fmt(body.lines)} lines · ${fmt(body.files)} files</div>`}
    ${hubIn ? html`<span class="hub">← ${fmt(hubIn)} files in</span>` : null}
    ${delta && !delta.isNew ? html`<span class=${`delta ${delta.pct >= 0 ? "up" : ""}`}>${delta.pct >= 0 ? "+" : ""}${delta.pct}% lines</span>` : null}
    ${delta?.isNew ? html`<span class="delta">new since March 2025</span>` : null}
    <${Handle} type="source" position=${Position.Bottom} style=${{ opacity: 0 }} />
  </div>`;
}
function LaneNode({ data }) {
  return html`<div class="lane-label" style=${{ width: data.w }}>${data.lane}</div>`;
}
function DGEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd, markerStart, style }) {
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12, offset: 18 });
  return html`<${React.Fragment}>
    <${BaseEdge} id=${id} path=${path} markerEnd=${markerEnd} markerStart=${markerStart} style=${style} />
    ${data.showLabel ? html`<${EdgeLabelRenderer}>
      <div class=${`edge-label ${data.fault ? "fault" : ""}`} style=${{ position: "absolute", transform: `translate(-50%,-50%) translate(${lx}px,${ly}px)` }}>
        ${data.text}
      </div></${EdgeLabelRenderer}>` : null}
  </${React.Fragment}>`;
}
const nodeTypes = { sheet: GroupNode, lane: LaneNode };
const edgeTypes = { dg: DGEdge };

function SheetMap({ repo, ego, drill, onDrill, selected, onSelect, focus, pulseKey, threshold, hideHub, only, diff, list, compact }) {
  const [model, setModel] = useState(null);
  const [hover, setHover] = useState(null);
  const rf = useReactFlow();
  const built = useMemo(() => buildGraph(repo, { drill, threshold, hideHub, only, diff, ego }), [repo, drill, threshold, hideHub, only, diff, ego]);

  useEffect(() => {
    let live = true;
    layout(built).then((l) => live && setModel({ ...built, ...l }));
    return () => { live = false; };
  }, [built]);

  useEffect(() => {
    if (!model) return;
    const t = setTimeout(() => rf.fitView({ padding: 0.12, duration: CAM }), 30);
    return () => clearTimeout(t);
  }, [model]);

  useEffect(() => {
    if (!model || !focus?.length) return;
    const ids = model.nodes.filter((n) => focus.includes(n.id) || (n.kind === "module" && focus.includes(n.m.id))).map((n) => ({ id: n.id }));
    if (ids.length) rf.fitView({ nodes: ids, padding: ids.length > 3 ? 0.25 : 0.9, duration: CAM, maxZoom: 1.3 });
  }, [pulseKey]);

  const G = groupMap(repo);
  const pre = useMemo(() => Object.fromEntries((repo.pre?.groups || []).map((g) => [g.id, g])), [repo]);
  const diffEdges = useMemo(() => {
    const m = {};
    for (const [s, d, a, r, c] of repo.drift?.groupArrows || []) m[`${s}|${d}`] = { a, r, c };
    return m;
  }, [repo]);
  const preEdge = useMemo(() => new Set((repo.pre?.groupEdges || []).map(([s, d]) => `${s}|${d}`)), [repo]);

  if (!model) return html`<div class="meta" style=${{ padding: 60 }}>Laying out ${drill ? "modules" : "groups"}…</div>`;

  const active = hover || selected;
  const near = new Set();
  if (active) { near.add(active); for (const e of model.edges) { if (e.s === active) near.add(e.d); if (e.d === active) near.add(e.s); } }
  const focusSet = new Set(focus || []);
  const maxF = Math.max(...model.edges.filter((e) => !e.hub).map((e) => e.f), 1);

  const nodes = model.nodes.map((n) => {
    const p = model.pos[n.id];
    let badges = [];
    if (!diff && n.kind === "group") badges = repo.top.filter((t) => t.groups.includes(n.id)).map((t) => ({ k: t.rank, cls: t.type === "project_rule" ? "rule" : "", title: `Fix ${t.rank}: ${fixTitle(t)}` }));
    let delta = null;
    if (diff && n.kind === "group") {
      const c = repo.drift?.groupCounts?.[n.id];
      if (c?.erosion) badges.push({ k: c.erosion, cls: "ero", title: `${c.erosion} erosion events` });
      if (c?.improvement) badges.push({ k: c.improvement, cls: "imp", title: `${c.improvement} improvement events` });
      const b = pre[n.id];
      delta = b ? { pct: Math.round(((n.g.lines - b.lines) / Math.max(b.lines, 1)) * 100) } : { isNew: true };
    }
    const dim = (active && !near.has(n.id)) || (focusSet.size && !focusSet.has(n.id) && !(n.kind === "module" && focusSet.has(n.m.id)));
    return {
      id: n.id, type: "sheet", position: p, width: n.w, height: n.h, className: dim ? "dim" : "",
      data: { n, hubIn: model.hubIn[n.id], badges, delta, picked: selected === n.id, pulse: focusSet.has(n.id) && pulseKey },
      selectable: true,
    };
  });
  for (const lb of model.laneBoxes) nodes.push({ id: `lane:${lb.lane}`, type: "lane", position: { x: lb.x, y: 0 }, data: { lane: lb.lane, w: lb.w }, draggable: false, selectable: false, focusable: false });

  const edges = model.edges.map((e, i) => {
    const on = active && (e.s === active || e.d === active);
    const dd = diff ? diffEdges[`${e.s}|${e.d}`] : null;
    const isNew = diff && !preEdge.has(`${e.s}|${e.d}`);
    const red = diff ? dd?.c > 0 : e.fault;
    const w = e.hub ? 1.2 : 1 + 3.2 * Math.log10(1 + e.f) / Math.log10(1 + maxF);
    const color = red ? "var(--fault)" : on ? "var(--ink)" : e.hub ? "#c3cace" : "#7d8890";
    let text = e.back ? `${fmt(e.f)} → · ← ${fmt(e.back)} files` : `${fmt(e.f)} files`;
    if (diff && dd) text = `${dd.a ? `+${dd.a}` : ""}${dd.a && dd.r ? " / " : ""}${dd.r ? `−${dd.r}` : ""} module arrows${dd.c ? ` · ${dd.c} into a cycle` : ""}`;
    return {
      id: `e${i}`, source: e.s, target: e.d, type: "dg",
      className: active && !on ? "dim" : "",
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
      markerStart: e.back ? { type: MarkerType.ArrowClosed, color, width: 14, height: 14, orient: "auto-start-reverse" } : undefined,
      style: { stroke: color, strokeWidth: on ? w + 0.8 : w, strokeDasharray: isNew || e.hub ? "6 4" : undefined },
      data: { showLabel: on || (ego && true) || (diff && dd && (dd.c || dd.a > 3)), text, fault: red },
    };
  });

  if (list) return html`<${MapList} repo=${repo} model=${model} G=${G} onSelect=${onSelect} />`;

  return html`<${ReactFlow} nodes=${nodes} edges=${edges} nodeTypes=${nodeTypes} edgeTypes=${edgeTypes}
      minZoom=${0.15} maxZoom=${2.2} nodesDraggable=${!compact} nodesConnectable=${false} elementsSelectable=${true}
      onNodeMouseEnter=${(_, n) => n.type === "sheet" && setHover(n.id)} onNodeMouseLeave=${() => setHover(null)}
      onNodeClick=${(_, n) => n.type === "sheet" && onSelect?.(n.id)}
      onNodeDoubleClick=${(_, n) => n.type === "sheet" && n.data.n.kind === "group" && onDrill?.(n.id)}
      onPaneClick=${() => onSelect?.(null)} proOptions=${{ hideAttribution: true }}
      ariaLabelConfig=${undefined}>
    ${!compact && html`<${Controls} showInteractive=${false} position="bottom-right" />`}
  </${ReactFlow}>`;
}

function MapList({ repo, model, G, onSelect }) {
  const name = (id) => { const n = model.nodes.find((x) => x.id === id); return n?.kind === "module" ? n.m.name : G[id] ? gname(G[id]) : id; };
  return html`<div class="maplist"><table>
    <caption class="meta" style=${{ textAlign: "left", padding: "10px 12px" }}>Same data as the map: ${model.nodes.length} boxes, ${model.edges.length} arrows shown.</caption>
    <thead><tr><th>From</th><th>To</th><th class="num">Files</th><th>Both ways</th></tr></thead>
    <tbody>${[...model.edges].sort((a, b) => b.f - a.f).map((e, i) => html`<tr key=${i}>
      <td><button class="btn" style=${{ minHeight: 24, padding: "2px 8px" }} onClick=${() => onSelect?.(e.s)}>${name(e.s)}</button></td>
      <td>${name(e.d)}</td><td class="num mono">${fmt(e.f)}</td><td>${e.fault ? html`<span class="cls erosion"><${TriangleAlert} size=${13} />cycle</span>` : "–"}</td></tr>`)}
    </tbody></table></div>`;
}

// ---------- shared chrome ----------
function Top({ r, route, onSearch }) {
  const views = r ? [["overview", "Overview"], ["finding", "Findings"], ["drift", "Since March 2025"], ["report", "Report"]] : [];
  return html`<header class="top">
    <a class="brand" href="#/" aria-label="DriftGuard, all repositories">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="1" y="2" width="20" height="5" rx="1.5" fill="#8fb8d9"/><rect x="1" y="8.5" width="20" height="5" rx="1.5" fill="#e8cf7a"/><rect x="1" y="15" width="20" height="5" rx="1.5" fill="#a6cf8a"/><path d="M13 1 L9 21" stroke="#e5533f" stroke-width="2"/></svg>
      DriftGuard</a>
    ${r && html`<span class="crumb"><a href="#/">Repos</a><${ChevronRight} size=${14} /><b>${REPO_NAME[r.id]}</b><span class="mono" style=${{ fontSize: 12 }}>${short(r.sha)}</span></span>`}
    <nav class="views" aria-label="Views">${views.map(([v, l]) => html`<a key=${v} href=${`#/${r.id}/${v}${v === "finding" ? "/1" : ""}`} aria-current=${route.view === v ? "page" : undefined}>${l}</a>`)}</nav>
    <button class="search" onClick=${onSearch} aria-label="Search modules, classes and findings"><${Search} size=${15} />Search<kbd>⌘K</kbd></button>
  </header>`;
}

function Placeholder({ title, body, lines = 3 }) {
  return html`<div class="ph" role="note">
    <div class="ph-h"><${MessageSquareText} size=${15} aria-hidden="true" />${title}</div>
    <p>${body}</p>
    <div class="bars" aria-hidden="true">${Array.from({ length: lines }, (_, i) => html`<i key=${i} style=${{ width: `${[92, 78, 60, 85][i % 4]}%` }}></i>`)}</div>
  </div>`;
}

// ---------- views ----------
function Repos() {
  return html`<main id="main"><div class="repos">
    <h1>Three repositories, measured the same way</h1>
    <p class="intro">Each row is one repository at its pinned commit. The strip shows its module groups by size. Verdicts compare today with the last commit before March 2025, adjusted for how much the code grew.</p>
    ${DATA.map((r) => {
      const byName = {};
      for (const g of r.groups) { byName[g.name] = byName[g.name] || { lines: 0, tint: g.tint, code: g.code }; byName[g.name].lines += g.lines; }
      const parts = Object.entries(byName).sort((a, b) => b[1].lines - a[1].lines);
      const total = parts.reduce((s, [, v]) => s + v.lines, 0);
      const lines = r.languages.reduce((s, l) => s + l.lines, 0);
      return html`<a class="repo-row" key=${r.id} href=${`#/${r.id}`}>
        <div><h2>${REPO_NAME[r.id]}</h2><p class="says">${sentence(r)}</p>
          <div class="vrow" style=${{ marginTop: 10, marginBottom: 0 }}><${Verdict} v=${verdictOf(r, "structure")} dim="structure" /><${Verdict} v=${verdictOf(r, "change_risk")} dim="change_risk" /></div></div>
        <div><div class="strata" role="img" aria-label=${`Module groups by size: ${parts.slice(0, 5).map(([n, v]) => `${n} ${Math.round((v.lines / total) * 100)}%`).join(", ")}`}>
            ${parts.map(([n, v]) => html`<i key=${n} style=${{ width: `${(v.lines / total) * 100}%`, background: v.tint }} title=${`${n}: ${fmt(v.lines)} lines`}></i>`)}</div>
          <div class="strata-key">${parts.slice(0, 5).map(([n, v]) => html`<span key=${n}><span class="unit" style=${{ background: v.tint }}>${v.code}</span> ${n}</span>`)}${parts.length > 5 ? html`<span>+${parts.length - 5} more</span>` : null}</div>
          <div class="repo-facts">
            <div><b>${fmt(lines)}</b>lines analysed</div><div><b>${r.groups.length}</b>module groups</div>
            <div><b>${fmt(r.findingTotal)}</b>findings, 5 to fix first</div>
            <div><b>${r.stability ? `${r.stability.identical}/${r.stability.runs}` : "–"}</b>identical runs</div>
            <div><b>${Math.round(r.seconds)} s</b>analysis time</div></div></div>
        <span class="btn">Open <${ArrowRight} size=${15} /></span>
      </a>`;
    })}
  </div></main>`;
}

function FixList({ r, current, onHover, onPick, compact }) {
  return html`<ol class="fixes">${r.top.map((t) => html`<li key=${t.rank}>
    <button class=${`fix ${t.type === "project_rule" ? "rule" : ""}`} aria-current=${current === t.rank ? "true" : undefined}
      onMouseEnter=${() => onHover?.(t)} onMouseLeave=${() => onHover?.(null)} onFocus=${() => onHover?.(t)} onBlur=${() => onHover?.(null)}
      onClick=${() => onPick(t)}>
      <span class="n" style=${compact ? {} : { viewTransitionName: `fix-${t.rank}` }}>${t.rank}</span>
      <span><span class="t">${fixTitle(t)}</span>
        <span class="f">${t.groups.slice(0, 1).map((gid) => { const g = groupMap(r)[gid]; return g ? html`<span class="unit" key=${gid} style=${{ background: g.tint }}>${g.code}</span>` : null; })}${TYPE[t.type]} · ${factLine(t)}</span></span>
    </button></li>`)}</ol>`;
}

function Overview({ r, q }) {
  const [drill, setDrill] = useState(q.get("group") || null);
  const [sel, setSel] = useState(null);
  const [focus, setFocus] = useState(null);
  const [pulseKey, setPulseKey] = useState(0);
  const [hideHub, setHideHub] = useState(true);
  const [list, setList] = useState(false);
  const [thr, setThr] = useState(() => defaultThreshold(r));
  const [pinned, setPinned] = useState(null);
  const G = groupMap(r);
  const maxF = Math.max(...r.groupEdges.map((e) => e[2]));

  const hoverFix = (t) => { setFocus(t ? (drill ? t.modules : t.groups) : pinned ? pinned.groups : null); if (t) setPulseKey((k) => k + 1); };
  const pickFix = (t) => go(`#/${r.id}/finding/${t.rank}`);
  const selG = sel && (G[sel] || null);
  const selMod = sel && !G[sel] ? r.groups.flatMap((g) => g.modules.map((m) => ({ ...m, g }))).find((m) => m.id === sel) : null;

  const rel = useMemo(() => {
    if (!selG) return null;
    const out = [], inn = [];
    for (const [s, d, f] of r.groupEdges) { if (s === d) continue; if (s === sel) out.push([d, f]); if (d === sel) inn.push([s, f]); }
    return { out: out.sort((a, b) => b[1] - a[1]).slice(0, 5), inn: inn.sort((a, b) => b[1] - a[1]).slice(0, 5) };
  }, [sel, r]);

  const lanes = [...new Set(r.groups.map((g) => g.lane || "shared"))];
  return html`<main id="main" class="ov">
    <section class="ov-left" aria-labelledby="verdict">
      <p class="v" id="verdict">${sentence(r)}</p>
      <p class="sub meta">${fmt(r.languages.reduce((s, l) => s + l.lines, 0))} lines · ${r.languages.map((l) => l.language === "java" ? "Java" : "TypeScript").join(" + ")} · commit <span class="mono">${short(r.sha)}</span> · ${r.stability ? `${r.stability.identical}/${r.stability.runs} identical runs` : ""}</p>
      <div class="vrow"><${Verdict} v=${verdictOf(r, "structure")} dim="structure" /><${Verdict} v=${verdictOf(r, "change_risk")} dim="change_risk" /></div>
      <h2 class="lbl">Fix first</h2>
      <p class="meta" style=${{ marginTop: 4 }}>Out of ${fmt(r.findingTotal)} findings. Hover one to see where it sits.</p>
      <${FixList} r=${r} onHover=${hoverFix} onPick=${pickFix} />
      <div class="ov-links">
        <a class="btn" href=${`#/${r.id}/drift`}><${Layers} size=${15} />What changed since March 2025</a>
        <a class="btn" href=${`#/${r.id}/report`}><${Printer} size=${15} />Report for sharing</a>
      </div>
    </section>

    <section class="ov-map" aria-label="Module map">
      <div class="map-tools">
        <div class="map-crumb">${drill
          ? html`<button onClick=${() => { setDrill(null); setSel(drill); }}>All groups</button><${ChevronRight} size=${13} /><b>${gname(G[drill])}</b><span class="meta">modules</span>`
          : html`<b>${r.groups.length} module groups</b><span class="meta">double-click one to open its modules</span>`}</div>
        <div class="seg" role="group" aria-label="Map or list">
          <button aria-pressed=${!list} onClick=${() => setList(false)}><${Network} size=${13} style=${{ verticalAlign: -2 }} /> Map</button>
          <button aria-pressed=${list} onClick=${() => setList(true)}><${List} size=${13} style=${{ verticalAlign: -2 }} /> List</button></div>
        <label class="thresh">Arrows ≥ <span class="mono">${thr}</span> files
          <input type="range" min="1" max=${Math.max(2, Math.round(maxF / 3))} value=${thr} onInput=${(e) => setThr(+e.target.value)} aria-label="Minimum files per arrow" /></label>
        ${!drill && lanes.length > 0 && html`<label class="thresh"><input type="checkbox" checked=${hideHub} onChange=${(e) => setHideHub(e.target.checked)} style=${{ width: "auto" }} />Fade arrows into core</label>`}
      </div>
      <${SheetMap} repo=${r} drill=${drill} onDrill=${(id) => { setDrill(id); setSel(null); }} selected=${sel} onSelect=${setSel}
        focus=${focus} pulseKey=${pulseKey} threshold=${thr} hideHub=${hideHub} list=${list} />
      <div class="map-key" aria-hidden=${list}>
        <span><span class="unit" style=${{ background: "#e8cf7a" }}>Co</span>group, size = lines</span>
        <span><svg width="26" height="8"><path d="M1 4h20" stroke="#7d8890" stroke-width="2"/><path d="M20 1l5 3-5 3z" fill="#7d8890"/></svg>uses, width = files</span>
        <span><svg width="26" height="8"><path d="M1 4h20" stroke="#b8251a" stroke-width="2.5"/><path d="M20 1l5 3-5 3z" fill="#b8251a"/></svg>fault: both directions (cycle)</span>
        <span><svg width="26" height="8"><path d="M1 4h24" stroke="#c3cace" stroke-width="1.5" stroke-dasharray="5 3"/></svg>into core</span>
        <span><span class="badge" style=${{ display: "inline-grid", width: 18, height: 18, fontSize: 11 }}>1</span>fix number</span>
      </div>
    </section>

    <aside class="ov-right" aria-label="Legend and selection">
      <section><h2 class="lbl">Legend, by size</h2>
        <div class="legend">${lanes.map((lane) => html`<${React.Fragment} key=${lane}>
          ${lanes.length > 1 && html`<div class="lane-h">${lane}</div>`}
          ${r.groups.filter((g) => (g.lane || "shared") === lane).sort((a, b) => b.lines - a.lines).map((g) => html`<button key=${g.id} aria-pressed=${sel === g.id}
            onClick=${() => { setSel(g.id); setFocus([g.id]); setPulseKey((k) => k + 1); }} onDoubleClick=${() => setDrill(g.id)}>
            <span class="sw" style=${{ background: g.tint }}>${g.code}</span><span>${g.name}</span><span class="num">${fmt(g.lines)}</span></button>`)}
        </${React.Fragment}>`)}</div></section>
      <section class="sel" aria-live="polite">
        <h2 class="lbl">Selected</h2>
        ${selG ? html`<div>
            <h3><span class="unit" style=${{ background: selG.tint }}>${selG.code}</span>${gname(selG)}</h3>
            <dl class="kv"><dt>Lines</dt><dd>${fmt(selG.lines)}</dd><dt>Files</dt><dd>${fmt(selG.files)}</dd><dt>Commits, 12 months</dt><dd>${fmt(selG.commits)}</dd><dt>Authors</dt><dd>${fmt(selG.authors)}</dd><dt>Modules</dt><dd>${selG.modules.length}</dd>${selG.coverage != null ? html`<dt>References resolved</dt><dd>${(selG.coverage * 100).toFixed(1)}%</dd>` : null}</dl>
            <div class="rel"><div class="lbl" style=${{ marginTop: 8 }}>Uses most</div><ul>${rel.out.map(([id, f]) => html`<li key=${id}><span>${gname(G[id])}</span><span class="mono">${fmt(f)}</span></li>`)}</ul>
              <div class="lbl">Used most by</div><ul>${rel.inn.map(([id, f]) => html`<li key=${id}><span>${gname(G[id])}</span><span class="mono">${fmt(f)}</span></li>`)}</ul></div>
            <button class="btn primary" onClick=${() => { setDrill(selG.id); setSel(null); }}>Open its ${selG.modules.length} modules <${ArrowRight} size=${14} /></button>
          </div>`
        : selMod ? html`<div><h3><span class="unit" style=${{ background: selMod.g.tint }}>${selMod.g.code}</span>${selMod.name}</h3>
            <p class="meta mono" style=${{ wordBreak: "break-all" }}>${selMod.id.replace("module:", "")}</p>
            <dl class="kv"><dt>Lines</dt><dd>${fmt(selMod.lines)}</dd><dt>Files</dt><dd>${fmt(selMod.files)}</dd><dt>Commits, 12 months</dt><dd>${fmt(selMod.commits)}</dd></dl></div>`
        : html`<p class="meta">Click a group on the map or in the legend. Its numbers and closest neighbours show here, and the map dims everything it doesn't touch.</p>`}
      </section>
      <${Placeholder} title="LLM judgement · placeholder" body="A short reading of the selected group will appear here once the judge runs. The numbers above are measured and stay the same." />
    </aside>
  </main>`;
}

const KW = /\b(import|export|from|public|private|protected|static|final|class|interface|return|if|else|for|while|const|let|new|this|async|await|void|extends|implements|try|catch|throw|switch|case|default)\b/;
const TOK = new RegExp(String.raw`(\/\/.*$|\/\*.*?(?:\*\/|$)|^\s*\*.*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|` + "`[^`]*`" + String.raw`)|` + KW.source, "g");
const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function highlight(line) {
  let out = "", last = 0;
  for (const m of line.matchAll(TOK)) {
    out += esc(line.slice(last, m.index));
    const cls = m[1] ? (/^(\/|\s*\*)/.test(m[1]) ? "tok-c" : "tok-s") : "tok-k";
    out += `<span class="${cls}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(line.slice(last));
}

function Finding({ r, arg }) {
  const rank = Math.min(5, Math.max(1, +arg || 1));
  const t = r.top[rank - 1];
  const [tab, setTab] = useState(0);
  const G = groupMap(r);
  useEffect(() => { setTab(0); }, [rank, r.id]);
  useEffect(() => {
    const k = (e) => {
      if (e.target.closest("input, textarea")) return;
      if (e.key === "j" || e.key === "ArrowDown" && e.altKey) go(`#/${r.id}/finding/${Math.min(5, rank + 1)}`);
      if (e.key === "k" || e.key === "ArrowUp" && e.altKey) go(`#/${r.id}/finding/${Math.max(1, rank - 1)}`);
    };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [rank, r.id]);

  const only = useMemo(() => {
    const s = new Set(t.groups);
    const scored = r.groupEdges.filter(([a, b]) => a !== b && (s.has(a) || s.has(b))).sort((x, y) => y[2] - x[2]);
    for (const [a, b] of scored.slice(0, 6)) { s.add(a); s.add(b); }
    return s;
  }, [t, r]);
  const ev = t.evidence[tab] || t.evidence[0];
  const isHotspot = t.type === "hotspot";
  const mainFacts = t.facts.filter((f) => f.name !== "in_maintainer_baseline");

  return html`<main id="main" class="fd">
    <nav class="fd-rail" aria-label="Fix first">
      <h2 class="lbl" style=${{ padding: "0 8px", marginBottom: 6 }}>Fix first</h2>
      <${FixList} r=${r} current=${rank} compact=${true} onPick=${(x) => go(`#/${r.id}/finding/${x.rank}`)} />
      <p class="hint">Next and previous: <kbd>j</kbd> <kbd>k</kbd></p>
      <p class="hint"><a href=${`#/${r.id}`}><${ArrowLeft} size=${12} /> Back to the map</a></p>
    </nav>
    <article class="fd-main" key=${`${r.id}-${rank}`}>
      <div class="fd-head">
        <div style=${{ display: "flex", gap: 14, alignItems: "flex-start" }}>
          <span class="badge ${t.type === "project_rule" ? "rule" : ""}" style=${{ width: 38, height: 38, fontSize: 18, flex: "none", viewTransitionName: `fix-${rank}`, border: 0 }}>${rank}</span>
          <div><h1>${t.title}</h1>
            <div class="fd-tags">
              <span class="chip">${TYPE[t.type]}</span><span class="chip">${LABEL[t.label] || t.label}</span><span class="chip">${DIM[t.dimension]}</span>
              ${t.groups.slice(0, 3).map((gid) => G[gid] && html`<span class="chip" key=${gid}><span class="unit" style=${{ background: G[gid].tint, height: 16, minWidth: 20, fontSize: 11 }}>${G[gid].code}</span>${gname(G[gid])}</span>`)}
              ${t.groups.length > 3 ? html`<span class="chip">+${t.groups.length - 3} groups</span>` : null}
            </div></div></div>
        <button class="btn" onClick=${copyLink}><${Copy} size=${14} />Copy link</button>
      </div>

      <div class="fd-grid">
        <div>
          <section class="sect" style=${{ marginTop: 0 }} aria-labelledby="facts-h"><h2 id="facts-h">Measured facts</h2>
            <table class="facts"><tbody>${mainFacts.map((f) => html`<tr key=${f.name}>
              <td>${factName(f.name)}${f.percentile != null && f.percentile >= 0.5 ? html`<div class="pct" style=${{ justifyContent: "flex-start", marginTop: 4 }}><span class="bar"><i style=${{ width: `${f.percentile * 100}%` }}></i></span>${pct(f.percentile)} in ${REPO_NAME[r.id]}</div>` : null}</td>
              <td class="val">${fmt(f.value)}<small>${f.unit}</small></td></tr>`)}
              ${t.facts.some((f) => f.name === "in_maintainer_baseline" && f.value) ? html`<tr><td>Maintainers already list this file in their baseline</td><td class="val" style=${{ fontSize: 16 }}>yes</td></tr>` : null}
            </tbody></table></section>

          <section class="sect" aria-labelledby="ev-h"><h2 id="ev-h"><${FileCode2} size=${17} />Evidence at commit <span class="mono" style=${{ fontWeight: 500 }}>${short(r.sha)}</span></h2>
            ${t.evidence.length > 1 && html`<div class="tabs" role="tablist">${t.evidence.map((e, i) => html`<button role="tab" key=${i} aria-selected=${tab === i} onClick=${() => setTab(i)}>${t.type === "project_rule" ? (i === 0 ? "The documented rule" : "The breaking import") : `Witness ${i + 1}`}</button>`)}${t.evidenceCount > t.evidence.length ? html`<span class="meta" style=${{ alignSelf: "center", marginLeft: 8 }}>${t.evidenceCount - t.evidence.length} more witnesses in the full view</span>` : null}</div>`}
            <div class="code">
              <div class="code-h"><span class="path" title=${ev.file}>${ev.file}</span><span class="mono" style=${{ whiteSpace: "nowrap" }}>lines ${ev.start}–${ev.end}</span>
                <a class="btn" style=${{ minHeight: 26, padding: "2px 8px", fontSize: 12 }} href=${`${r.url}/blob/${r.sha}/${ev.file}#L${ev.start}-L${ev.end}`} target="_blank" rel="noopener">GitHub</a></div>
              <pre tabindex="0" aria-label=${`Code from ${ev.file}`}>${ev.lines.map((l, i) => {
                const n = ev.start + i;
                const hl = t.type === "oversized_component" || t.type === "project_rule" ? i >= 3 && i <= ev.lines.length - 4 : true;
                return html`<div class=${`ln ${hl && t.type !== "hotspot" ? "hl" : ""}`} key=${n}><span>${n}</span><span dangerouslySetInnerHTML=${{ __html: highlight(l) || " " }}></span></div>`;
              })}</pre>
            </div>
            ${isHotspot && html`<p class="meta" style=${{ marginTop: 8 }}>The method starts at line ${ev.start}. Commits below touched the file; they don't prove this method changed.</p>`}
          </section>

          ${t.commits.length ? html`<section class="sect" aria-labelledby="c-h"><h2 id="c-h"><${GitCommitHorizontal} size=${17} />Recent commits on this file</h2>
            <ul class="commits">${t.commits.map((c) => html`<li key=${c.sha}><a class="mono" href=${`${r.url}/commit/${c.sha}`} target="_blank" rel="noopener">${short(c.sha)}</a><span>${c.subject}<span class="meta"> · ${c.date}</span></span></li>`)}</ul></section>` : null}
        </div>

        <div>
          <${Placeholder} title="LLM judgement · placeholder" lines=${4}
            body="An evidence-based reading of these facts goes here: which maintenance task gets harder, what to inspect first, and how sure it is. It is written by the LLM, cites the lines on the left, and never changes the ranking." />
          <section class="sect"><h2>First step</h2><div class="first">${t.firstInspection ? t.firstInspection.split(/(\S+:\d+)/).map((p, i) => (i % 2 ? html`<code key=${i}>${p}</code>` : p)) : "Inspect the cited lines first."}</div></section>
          <section class="sect"><h2>Allowed remedies</h2>
            <p class="meta">From the modifiability-tactics catalogue, chosen by finding type.</p>
            <div class="fd-tags">${(t.tactics.length ? t.tactics : ["inspect first"]).map((x) => html`<span class="chip" key=${x}>${TACTIC[x] || x}</span>`)}</div></section>
          <section class="sect"><h2>Effort</h2><${Placeholder} title="Effort estimate · placeholder" lines=${1} body="Small, medium or large, with one sentence of reasoning, once the judge runs." /></section>
          <section class="sect" aria-labelledby="where-h"><h2 id="where-h">Where it sits</h2>
            <div class="mini"><${ReactFlowProvider}><${SheetMap} repo=${r} ego=${t.groups} pulseKey=${rank} threshold=${1} hideHub=${false} compact=${true} onSelect=${() => {}} /></${ReactFlowProvider}></div>
            <p class="meta" style=${{ marginTop: 6 }}><a href=${`#/${r.id}`}>Open on the full map</a></p></section>
        </div>
      </div>
    </article>
  </main>`;
}

const KIND = {
  cycle_grew: (e) => `Cycle grew from ${e.before} to ${e.after} modules`,
  cycle_appeared: (e) => `New cycle across ${e.after} modules`,
  cycle_shrank: (e) => `Cycle shrank from ${e.before} to ${e.after} modules`,
  cycle_broken: () => "Cycle broken",
  oversized_grew: (e) => `${e.name} grew from ${fmt(e.before)} to ${fmt(e.after)} lines`,
  oversized_entered: (e) => `${e.name} became oversized at ${fmt(e.after)} lines`,
  oversized_split: (e) => `${e.name} was split (was ${fmt(e.before)} lines)`,
  oversized_left: (e) => `${e.name} left the oversized set`,
  hotspot_entered: (e) => `${e.name} became a hotspot`,
  hotspot_left: (e) => `${e.name} is no longer a hotspot`,
  rule_violations_up: (e) => `Rule breaches rose from ${e.before} to ${e.after}`,
  rule_violations_down: (e) => `Rule breaches fell from ${e.before} to ${e.after}`,
};
const evText = (e) => (KIND[e.kind] ? KIND[e.kind](e) : e.kind);
const MEASURE = { modules_in_cycles: ["Modules inside a cycle", "share of modules", (v) => `${(v * 100).toFixed(0)}%`], oversized: ["Oversized components", "per 1,000 lines", (v) => v.toFixed(3)], hotspots: ["Hotspots", "per 1,000 lines", (v) => v.toFixed(3)] };

function Drift({ r }) {
  const d = r.drift;
  const [cls, setCls] = useState("all");
  const [dim, setDim] = useState("all");
  const [pick, setPick] = useState(null);
  const [pulseKey, setPulseKey] = useState(0);
  if (!d) return html`<main id="main"><div class="dr"><p>No March 2025 snapshot for this repository.</p></div></main>`;
  const all = [...d.erosions, ...d.improvements, ...d.neutral];
  const rows = all.filter((e) => (cls === "all" || e.cls === cls) && (dim === "all" || e.dim === dim));
  const choose = (e) => { setPick(e.id); setPulseKey((k) => k + 1); };
  const picked = all.find((e) => e.id === pick);
  const before = r.pre.lines, after = r.languages.reduce((s, l) => s + l.lines, 0);

  const Top3 = ({ list, title, Icon, c }) => html`<div class="top3"><h2><${Icon} size=${16} style=${{ color: c }} />${title}</h2>
    <ol>${list.slice(0, 3).map((e, i) => html`<li key=${e.id} aria-current=${pick === e.id ? "true" : undefined} onClick=${() => choose(e)} tabindex="0" onKeyDown=${(k) => k.key === "Enter" && choose(e)}>
      <span class="mono" style=${{ color: c, fontWeight: 600 }}>${i + 1}</span>
      <span><span style=${{ fontWeight: 600, wordBreak: "break-word" }}>${evText(e)}</span><div class="ba">${DIM[e.dim]}${e.groups.length ? ` · ${e.groups.length} group${e.groups.length > 1 ? "s" : ""}` : ""}</div></span></li>`)}</ol></div>`;

  return html`<main id="main"><div class="dr">
    <div class="dr-head"><div>
      <h1>${sentence(r)}</h1>
      <p class="meta" style=${{ marginTop: 8 }}>Comparing <span class="mono">${short(r.preSha)}</span> (${r.preCommitted || "Feb 2025"}, ${fmt(before)} lines) with <span class="mono">${short(r.sha)}</span> (${fmt(after)} lines). Rates are per size, so growth alone doesn't count as erosion. Changes in brand-new code count as neutral.</p></div>
      <button class="btn" onClick=${copyLink}><${Copy} size=${14} />Copy link</button></div>

    <div class="dims">${d.verdicts.map((v) => html`<section class="dim" key=${v.dimension}>
      <h2>${DIM[v.dimension]}<${Verdict} v=${v.verdict} dim=${v.dimension} /></h2>
      ${v.measures.map((m) => { const [n, u, f] = MEASURE[m.name] || [m.name, m.unit, (x) => x]; return html`<div class="measure" key=${m.name}>
        <span>${n}</span><span class="ba">${f(m.before)}<span>→</span>${f(m.after)}</span><span class="u">${u} · ${m.trend}</span></div>`; })}
      <div class="cnt"><span><b>${v.erosions}</b> erosions</span><span><b>${v.improvements}</b> improvements</span></div></section>`)}</div>

    <div class="dr-body">
      <section class="dr-map" aria-label="Map of changes since March 2025">
        <div class="map-tools"><div class="map-crumb"><b>Today's groups</b><span class="meta">${picked ? evText(picked) : "pick a change to locate it"}</span></div></div>
        <${ReactFlowProvider}><${SheetMap} repo=${r} diff=${true} threshold=${defaultThreshold(r)} hideHub=${true} focus=${picked?.groups} pulseKey=${pulseKey} onSelect=${() => {}} /></${ReactFlowProvider}>
        <div class="map-key"><span><span class="badge ero" style=${{ display: "inline-grid", width: 18, height: 18, fontSize: 10 }}>9</span>erosion events</span><span><span class="badge imp" style=${{ display: "inline-grid", width: 18, height: 18, fontSize: 10 }}>2</span>improvements</span><span><svg width="26" height="8"><path d="M1 4h20" stroke="#7d8890" stroke-width="2" stroke-dasharray="5 3"/></svg>new arrow</span><span><svg width="26" height="8"><path d="M1 4h20" stroke="#b8251a" stroke-width="2.5"/></svg>new arrows into a cycle</span><span>+% = growth in lines</span></div>
      </section>
      <div>
        <${Top3} list=${d.erosions} title="Biggest erosions" Icon=${TriangleAlert} c="var(--fault)" />
        <${Top3} list=${d.improvements} title="Biggest improvements" Icon=${CircleCheck} c="var(--survey)" />
        <${Placeholder} title="LLM reading of the drift · placeholder" body="Whether these changes look deliberate (a planned split, a new feature area) or like erosion. Written by the LLM over the measured events above." />
      </div>
    </div>

    <section class="ev" aria-labelledby="ev-h2"><h2 id="ev-h2" style=${{ fontSize: 16, marginBottom: 10 }}>All changes</h2>
      <div class="ev-tools">
        <div class="seg" role="group" aria-label="Filter by class">${[["all", "All"], ["erosion", "Erosion"], ["improvement", "Improvement"], ["neutral", "Neutral"]].map(([k, l]) => html`<button key=${k} aria-pressed=${cls === k} onClick=${() => setCls(k)}>${l}${k !== "all" ? html` <span class="mono">${d.counts[k] || 0}</span>` : null}</button>`)}</div>
        <div class="seg" role="group" aria-label="Filter by dimension">${[["all", "Both"], ["structure", "Structure"], ["change_risk", "Change risk"]].map(([k, l]) => html`<button key=${k} aria-pressed=${dim === k} onClick=${() => setDim(k)}>${l}</button>`)}</div>
        <span class="meta">Showing ${rows.length} of the most important ${all.length}</span></div>
      <table><thead><tr><th>Change</th><th>Class</th><th>Dimension</th><th class="num">Before</th><th class="num">After</th><th></th></tr></thead>
        <tbody>${rows.length ? rows.map((e) => html`<tr key=${e.id}><td style=${{ wordBreak: "break-word" }}>${evText(e)}${e.newCode ? html` <span class="chip">new code</span>` : null}</td>
          <td><span class=${`cls ${e.cls}`}>${e.cls === "erosion" ? html`<${TriangleAlert} size=${13} />` : e.cls === "improvement" ? html`<${CircleCheck} size=${13} />` : html`<${Minus} size=${13} />`}${e.cls}</span></td>
          <td>${DIM[e.dim]}</td><td class="num mono">${fmt(e.before)}</td><td class="num mono">${fmt(e.after)}</td>
          <td>${e.groups.length ? html`<button class="btn" style=${{ minHeight: 26, padding: "2px 8px", fontSize: 12 }} onClick=${() => { choose(e); scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }); }}>Locate</button>` : null}</td></tr>`)
        : html`<tr><td colspan="6" class="meta">No changes match these filters. Try "All".</td></tr>`}</tbody></table></section>
  </div></main>`;
}

function Report({ r }) {
  const lines = r.languages.reduce((s, l) => s + l.lines, 0);
  return html`<main id="main"><article class="rp">
    <div style=${{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
      <div><p class="lbl">Maintainability report</p><h1>${REPO_NAME[r.id]} at <span class="mono">${short(r.sha)}</span></h1></div>
      <button class="btn" onClick=${() => print()}><${Printer} size=${14} />Print</button></div>
    <p style=${{ marginTop: 16, fontSize: 18 }}>${sentence(r)}</p>
    <h2>Summary</h2>
    <${Placeholder} title="Maintainer summary · placeholder" lines=${4} body="The LLM's short summary for maintainers goes here. Every claim in it will cite a finding number below." />
    <h2>Fix first</h2>
    <ol class="rf">${r.top.map((t) => html`<li key=${t.rank}><a href=${`#/${r.id}/finding/${t.rank}`}><b>${t.title}</b></a>
      <div class="meta">${TYPE[t.type]} · ${LABEL[t.label] || t.label} · ${factLine(t)}</div>
      <div class="meta mono" style=${{ fontSize: 12, wordBreak: "break-all" }}>${t.evidence[t.evidence.length - 1].file}:${t.evidence[t.evidence.length - 1].start}</div></li>`)}</ol>
    <h2>Since March 2025</h2>
    <table><tbody>${(r.drift?.verdicts || []).map((v) => html`<tr key=${v.dimension}><td>${DIM[v.dimension]}</td><td><${Verdict} v=${v.verdict} dim=${v.dimension} /></td><td class="num mono">${v.erosions} erosions · ${v.improvements} improvements</td></tr>`)}</tbody></table>
    <h2>Method and numbers</h2>
    <table><tbody>
      <tr><td>Lines analysed</td><td class="num mono">${fmt(lines)}</td></tr>
      ${r.coverage.map((c) => html`<tr key=${c.language}><td>References resolved, ${c.language === "java" ? "Java" : "TypeScript"} (target ${Math.round(c.target * 100)}%)</td><td class="num mono">${(c.ratio * 100).toFixed(1)}%</td></tr>`)}
      <tr><td>Commits in the 12-month window</td><td class="num mono">${fmt(r.history.commits)}</td></tr>
      <tr><td>Identical runs</td><td class="num mono">${r.stability ? `${r.stability.identical}/${r.stability.runs}` : "–"}</td></tr>
      <tr><td>Analysis time</td><td class="num mono">${Math.round(r.seconds)} s</td></tr>
    </tbody></table>
    <h2>AI ledger</h2>
    <${Placeholder} title="LLM calls · placeholder" lines=${2} body="Each LLM call with its purpose, model, tokens and cost appears here once the judge runs. Stages 1–5 make no LLM calls." />
  </article></main>`;
}

// ---------- palette ----------
function Palette({ open, onClose, r }) {
  const [q, setQ] = useState(""); const [i, setI] = useState(0); const ref = useRef();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) { d.showModal(); setQ(""); setI(0); } if (!open && d.open) d.close(); }, [open]);
  const items = useMemo(() => {
    const out = DATA.map((x) => ({ k: "Repository", t: REPO_NAME[x.id], h: `#/${x.id}` }));
    if (r) {
      out.push(...[["Overview", ""], ["Since March 2025", "/drift"], ["Report", "/report"]].map(([t, h]) => ({ k: "View", t, h: `#/${r.id}${h}` })));
      out.push(...r.top.map((t) => ({ k: `Fix ${t.rank}`, t: fixTitle(t), h: `#/${r.id}/finding/${t.rank}` })));
      out.push(...r.groups.map((g) => ({ k: "Group", t: gname(g), h: `#/${r.id}?group=${encodeURIComponent(g.id)}` })));
      out.push(...r.groups.flatMap((g) => g.modules.map((m) => ({ k: "Module", t: m.name, sub: m.id.replace("module:", ""), h: `#/${r.id}?group=${encodeURIComponent(g.id)}` }))));
    }
    const s = q.toLowerCase();
    return out.filter((x) => !s || `${x.t} ${x.sub || ""}`.toLowerCase().includes(s)).slice(0, 40);
  }, [q, r]);
  const run = (x) => { onClose(); go(x.h); };
  return html`<dialog class="pal" ref=${ref} onClose=${onClose} onClick=${(e) => e.target === ref.current && onClose()} aria-label="Search">
    <input autofocus placeholder="Jump to a repo, view, finding, group or module" value=${q} onInput=${(e) => { setQ(e.target.value); setI(0); }}
      onKeyDown=${(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setI((v) => Math.min(items.length - 1, v + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setI((v) => Math.max(0, v - 1)); } if (e.key === "Enter" && items[i]) run(items[i]); }}
      role="combobox" aria-expanded="true" aria-controls="pal-list" />
    <ul id="pal-list" role="listbox">${items.length ? items.map((x, j) => html`<li key=${j}><button role="option" aria-selected=${i === j} onClick=${() => run(x)} onMouseEnter=${() => setI(j)}><span class="k">${x.k}</span><span>${x.t}${x.sub ? html` <span class="meta mono" style=${{ fontSize: 11 }}>${x.sub}</span>` : null}</span></button></li>`)
      : html`<li class="meta" style=${{ padding: 12 }}>Nothing matches "${q}".</li>`}</ul>
  </dialog>`;
}

function App() {
  const [route, setRoute] = useState(parse);
  const [pal, setPal] = useState(false);
  useEffect(() => {
    const h = () => { setRoute(parse()); };
    const k = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPal(true); } };
    addEventListener("hashchange", h); addEventListener("keydown", k);
    return () => { removeEventListener("hashchange", h); removeEventListener("keydown", k); };
  }, []);
  const r = route.repo ? repoBy(route.repo) : null;
  useEffect(() => { document.title = r ? `${REPO_NAME[r.id]} · DriftGuard` : "DriftGuard"; }, [r]);
  let view;
  if (!r) view = html`<${Repos} />`;
  else if (route.view === "finding") view = html`<${Finding} r=${r} arg=${route.arg} />`;
  else if (route.view === "drift") view = html`<${Drift} r=${r} />`;
  else if (route.view === "report") view = html`<${Report} r=${r} />`;
  else view = html`<${ReactFlowProvider} key=${r.id + (route.q.get("group") || "")}><${Overview} r=${r} q=${route.q} /></${ReactFlowProvider}>`;
  return html`<div class="shell"><${Top} r=${r} route=${route} onSearch=${() => setPal(true)} />${view}
    <${Palette} open=${pal} onClose=${() => setPal(false)} r=${r} /><div id="toast" class="toast" role="status" aria-live="polite"></div></div>`;
}

createRoot(document.getElementById("root")).render(html`<${App} />`);
