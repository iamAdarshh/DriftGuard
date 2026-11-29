import { ReactFlowProvider } from "@xyflow/react";
import { ArrowRight, ChevronRight, Flame, List, Network, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { useMemo, useState } from "react";
import { FixRail } from "../components/FixList";
import { SheetMap } from "../components/SheetMap";
import { Placeholder, Unit } from "../components/bits";
import { fmt, gname, groupMap } from "../lib/format";
import { SMALL, defaultThreshold } from "../lib/graph";
import { repoHref } from "../lib/route";
import type { Repo, TopFinding } from "../lib/types";

export function Overview({ r, initialGroup }: { r: Repo; initialGroup: string | null }) {
  return (
    <ReactFlowProvider>
      <OverviewInner r={r} initialGroup={initialGroup} />
    </ReactFlowProvider>
  );
}

function OverviewInner({ r, initialGroup }: { r: Repo; initialGroup: string | null }) {
  const G = groupMap(r);
  const [drill, setDrill] = useState<string | null>(initialGroup && G[initialGroup] ? initialGroup : null);
  const [sel, setSel] = useState<string | null>(null);
  const [focus, setFocus] = useState<string[] | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const [hideHub, setHideHub] = useState(true);
  const [list, setList] = useState(() => innerWidth < 760);
  const [thr, setThr] = useState(() => defaultThreshold(r));
  const [drawer, setDrawer] = useState(() => innerWidth >= 1500);
  const maxF = Math.max(...r.groupEdges.map((e) => e[2]));
  const lanes = [...new Set(r.groups.map((g) => g.lane ?? "all"))];

  const select = (id: string | null) => {
    setSel(id);
    if (id) setDrawer(true);
  };
  const hoverFix = (t: TopFinding | null) => {
    setFocus(t ? (drill ? t.modules : t.groups) : null);
    if (t) setPulseKey((k) => k + 1);
  };
  const selG = sel ? G[sel] : undefined;
  const selMod = useMemo(
    () =>
      sel && !G[sel]
        ? r.groups.flatMap((g) => g.modules.map((m) => ({ ...m, g }))).find((m) => m.id === sel)
        : undefined,
    [sel, r, G],
  );
  const rel = useMemo(() => {
    if (!sel) return null;
    const out: [string, number][] = [];
    const inn: [string, number][] = [];
    for (const [s, d, f] of r.groupEdges) {
      if (s === d) continue;
      if (s === sel) out.push([d, f]);
      if (d === sel) inn.push([s, f]);
    }
    return { out: out.sort((a, b) => b[1] - a[1]).slice(0, 5), inn: inn.sort((a, b) => b[1] - a[1]).slice(0, 5) };
  }, [sel, r]);
  const hotInSel = selG ? r.hotspots.filter((h) => h.group === selG.id) : [];

  const keyGroup = [...r.groups].sort((a, b) => b.lines - a.lines)[0];
  const hasRule = r.top.some((t) => t.type === "project_rule");
  const totalGroupLines = r.groups.reduce((a, g) => a + g.lines, 0);
  /** Groups the map leaves out (the 1.5% cut in lib/graph.ts); the legend still lists them. */
  const offIds = new Set(r.groups.filter((g) => g.lines / totalGroupLines < SMALL).map((g) => g.id));
  const offMap = offIds.size;

  return (
    <main id="main" className="ov">
      <FixRail r={r} onHover={hoverFix} />

      <section className={`ov-map ${drawer ? "with-drawer" : ""}`} aria-labelledby="map-h">
        <div className="map-tools">
          <h2 id="map-h" className="map-title">
            Trace / Graph
          </h2>
          <div className="map-crumb">
            {drill ? (
              <>
                <button
                  className="link"
                  onClick={() => {
                    setDrill(null);
                    select(drill);
                  }}
                >
                  All groups
                </button>
                <ChevronRight size={13} aria-hidden="true" />
                <b>{gname(G[drill])}</b>
                <span className="meta">{G[drill].modules.length} modules</span>
              </>
            ) : (
              <>
                <b>{r.groups.length} module groups</b>
                <span className="meta">double-click to open</span>
              </>
            )}
          </div>
          <div className="seg" role="group" aria-label="Map or list">
            <button aria-pressed={!list} onClick={() => setList(false)}>
              <Network size={13} aria-hidden="true" /> Map
            </button>
            <button aria-pressed={list} onClick={() => setList(true)}>
              <List size={13} aria-hidden="true" /> List
            </button>
          </div>
          <div className="thresh" role="group" aria-label="Arrows shown">
            <label className="thresh-i">
              Arrows ≥ <span className="mono">{thr}</span> files
              <input
                type="range"
                min={1}
                max={Math.max(2, Math.round(maxF / 3))}
                value={thr}
                onChange={(e) => setThr(+e.target.value)}
              />
            </label>
            {!drill && (
              <label className="thresh-i">
                <input type="checkbox" checked={hideHub} onChange={(e) => setHideHub(e.target.checked)} />
                Fade into core
              </label>
            )}
          </div>
          <button
            className="btn tool-end"
            onClick={() => setDrawer((v) => !v)}
            aria-expanded={drawer}
            aria-controls="drawer"
          >
            {drawer ? (
              <PanelRightClose size={15} aria-hidden="true" />
            ) : (
              <PanelRightOpen size={15} aria-hidden="true" />
            )}
            Legend
          </button>
        </div>

        <div className="map-canvas">
          <SheetMap
            repo={r}
            drill={drill}
            onDrill={(id) => {
              setDrill(id);
              setSel(null);
            }}
            selected={sel}
            onSelect={select}
            focus={focus}
            pulseKey={pulseKey}
            threshold={thr}
            hideHub={hideHub}
            list={list}
          />
        </div>

        {!list && (
          <div className="map-key">
            <span>
              {/* A real group's swatch, so its colour and code match a box on the map. */}
              <span className="unit sm" style={{ background: keyGroup?.tint }}>
                {keyGroup?.code}
              </span>
              group, size = lines
            </span>
            <span>
              <svg width="28" height="10" aria-hidden="true">
                <path d="M1 5h21" stroke="var(--edge)" strokeWidth="2" />
                <path d="M21 1l6 4-6 4z" fill="var(--edge)" />
              </svg>
              uses, width = files
            </span>
            <span>
              <svg width="32" height="10" aria-hidden="true">
                <path d="M6 5h20" stroke="var(--fault)" strokeWidth="2.5" />
                <path d="M7 1L1 5l6 4z" fill="var(--fault)" />
                <path d="M25 1l6 4-6 4z" fill="var(--fault)" />
              </svg>
              both ways: a cycle
            </span>
            <span>
              <svg width="28" height="10" aria-hidden="true">
                <path d="M1 5h26" stroke="var(--hub)" strokeWidth="1.6" strokeDasharray="5 3" />
              </svg>
              into core
            </span>
            <span>
              <Flame size={13} aria-hidden="true" />
              hotspots in the group
            </span>
            <span>
              <span className="badge key">1</span>
              finding number
            </span>
            {hasRule && (
              <span>
                <span className="badge key rule">1</span>
                rule breach
              </span>
            )}
          </div>
        )}

        <aside
          id="drawer"
          className={`drawer ${drawer ? "open" : ""}`}
          aria-label="Legend and selection"
          hidden={!drawer}
        >
          <div className="drawer-h">
            <h2 className="lbl">{selG || selMod ? "Selected" : "Legend, by size"}</h2>
            <button
              className="icon-btn"
              onClick={() => (sel ? setSel(null) : setDrawer(false))}
              aria-label={sel ? "Clear selection" : "Close legend"}
            >
              <X size={16} />
            </button>
          </div>
          {selG ? (
            <div className="sel" aria-live="polite">
              <h3>
                <Unit g={selG} />
                {gname(selG)}
              </h3>
              <dl className="kv">
                <dt>Lines</dt>
                <dd>{fmt(selG.lines)}</dd>
                <dt>Files</dt>
                <dd>{fmt(selG.files)}</dd>
                <dt>Commits, 12 months</dt>
                <dd>{fmt(selG.commits)}</dd>
                <dt>Authors</dt>
                <dd>{fmt(selG.authors)}</dd>
                <dt>Hotspots</dt>
                <dd>{hotInSel.length}</dd>
                {selG.coverage != null && (
                  <>
                    <dt>References resolved</dt>
                    <dd>{(selG.coverage * 100).toFixed(1)}%</dd>
                  </>
                )}
              </dl>
              {rel && (
                <div className="rel">
                  <h4 className="lbl">Uses most</h4>
                  <ul>
                    {rel.out.map(([id, f]) => (
                      <li key={id}>
                        <span>{gname(G[id])}</span>
                        <span className="mono">{fmt(f)}</span>
                      </li>
                    ))}
                  </ul>
                  <h4 className="lbl">Used most by</h4>
                  <ul>
                    {rel.inn.map(([id, f]) => (
                      <li key={id}>
                        <span>{gname(G[id])}</span>
                        <span className="mono">{fmt(f)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="drawer-actions">
                {drill !== selG.id && (
                  <button
                    className="btn primary"
                    onClick={() => {
                      setDrill(selG.id);
                      setSel(null);
                    }}
                  >
                    Open its {selG.modules.length} modules <ArrowRight size={14} aria-hidden="true" />
                  </button>
                )}
                {hotInSel.length > 0 && (
                  <a className="btn" href={repoHref(r, "/hotspots", { group: selG.id })}>
                    <Flame size={14} aria-hidden="true" />
                    Its {hotInSel.length} hotspots
                  </a>
                )}
              </div>
              <Placeholder
                title="LLM judgement · placeholder"
                body="A short reading of this group will appear here once the judge runs. The numbers above are measured and stay the same."
              />
            </div>
          ) : selMod ? (
            <div className="sel" aria-live="polite">
              <h3>
                <Unit g={selMod.g} />
                {selMod.name}
              </h3>
              <p className="meta mono path">{selMod.id.replace("module:", "")}</p>
              <dl className="kv">
                <dt>Lines</dt>
                <dd>{fmt(selMod.lines)}</dd>
                <dt>Files</dt>
                <dd>{fmt(selMod.files)}</dd>
                <dt>Commits, 12 months</dt>
                <dd>{fmt(selMod.commits)}</dd>
              </dl>
            </div>
          ) : (
            <div className="legend">
              {lanes.map((lane) => (
                <div key={lane}>
                  {lanes.length > 1 && <div className="lane-h">{lane}</div>}
                  {r.groups
                    .filter((g) => (g.lane ?? "all") === lane)
                    .sort((a, b) => b.lines - a.lines)
                    .map((g) => (
                      <button
                        key={g.id}
                        className={offIds.has(g.id) ? "off" : undefined}
                        onClick={() => {
                          select(g.id);
                          setFocus([g.id]);
                          setPulseKey((k) => k + 1);
                        }}
                        onDoubleClick={() => setDrill(g.id)}
                      >
                        <span className="sw" style={{ background: g.tint }}>
                          {g.code}
                        </span>
                        <span>
                          {g.name}
                          {offIds.has(g.id) && <span className="off-tag">off map</span>}
                        </span>
                        <span className="num">{fmt(g.lines)}</span>
                      </button>
                    ))}
                </div>
              ))}
              {offMap > 0 && (
                <p className="meta legend-note">
                  Rows marked <i>off map</i> are under 1.5% of the code, so the map leaves them out.
                </p>
              )}
            </div>
          )}
        </aside>
      </section>
    </main>
  );
}
