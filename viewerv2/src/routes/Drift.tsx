import { ReactFlowProvider } from "@xyflow/react";
import { ChevronLeft, ChevronRight, CircleCheck, MapPin, Minus, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SheetMap } from "../components/SheetMap";
import { CopyLinkButton, Verdict } from "../components/bits";
import {
  DIM,
  MEASURE,
  driftContext,
  driftHeadline,
  eventText,
  fmt,
  pctChange,
  reduced,
  since,
  verdictRule,
} from "../lib/format";
import { defaultThreshold } from "../lib/graph";
import type { Dimension, DriftEvent, EventClass, Repo } from "../lib/types";

const CLS_ICON: Record<EventClass, LucideIcon> = { erosion: TriangleAlert, improvement: CircleCheck, neutral: Minus };
const CLS_TAB: Record<EventClass, string> = { erosion: "Erosions", improvement: "Improvements", neutral: "Neutral" };
/** Rows per page in the change list, so it never becomes a long wall. */
const PAGE = 20;
/** How far a picked change zooms in: close enough to read, far enough to keep its neighbours in view. */
const FOCUS_ZOOM = 0.6;

/** A change can be found on the map only when it sits in at least one module group. */
const onMap = (e: DriftEvent) => e.groups.length > 0;

function Top3({
  list,
  title,
  cls,
  pick,
  onPick,
}: {
  list: DriftEvent[];
  title: string;
  cls: EventClass;
  pick: string | null;
  onPick: (e: DriftEvent) => void;
}) {
  const Icon = CLS_ICON[cls];
  return (
    <div className={`top3 ${cls}`}>
      <h3>
        <Icon size={16} aria-hidden="true" />
        {title}
      </h3>
      {list.length === 0 ? (
        <p className="meta">None measured.</p>
      ) : (
        <ol>
          {list.slice(0, 3).map((e, i) => {
            const body = (
              <>
                <span className="mono n">{i + 1}</span>
                <span>
                  <span className="t">{eventText(e)}</span>
                  <span className="ba">
                    {DIM[e.dim]}
                    {onMap(e)
                      ? ` · ${e.groups.length} group${e.groups.length > 1 ? "s" : ""}`
                      : " · not on the map (file-level change)"}
                  </span>
                </span>
              </>
            );
            return (
              <li key={e.id}>
                {onMap(e) ? (
                  <button aria-pressed={pick === e.id} onClick={() => onPick(e)}>
                    {body}
                  </button>
                ) : (
                  <div className="top3-static">{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function Drift({ r }: { r: Repo }) {
  const d = r.drift;
  const [cls, setCls] = useState<EventClass>("erosion");
  const [dim, setDim] = useState<"all" | Dimension>("all");
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState<string | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  const mapRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const when = since(r) ?? "the baseline";

  // Esc clears a picked change (the map zooms back out).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pick && !document.activeElement?.closest("input, select, textarea, dialog"))
        setPick(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [pick]);

  if (!d)
    return (
      <main id="main" className="dr">
        <header className="dr-head">
          <h1>{driftHeadline(r)}</h1>
          <p className="meta">Run the analyzer's compare command against an earlier commit to add a baseline.</p>
        </header>
      </main>
    );

  const listed: Record<EventClass, DriftEvent[]> = {
    erosion: d.erosions,
    improvement: d.improvements,
    neutral: d.neutral,
  };
  const all = [...d.erosions, ...d.improvements, ...d.neutral];
  const rows = listed[cls].filter((e) => dim === "all" || e.dim === dim);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  const picked = all.find((e) => e.id === pick);
  const scrollTo = (el: HTMLElement | null) => el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });

  const choose = (e: DriftEvent) => {
    setPick(e.id);
    setPulseKey((k) => k + 1);
  };
  const locate = (e: DriftEvent) => {
    choose(e);
    scrollTo(mapRef.current);
  };
  /** A card's counts open the list on that class and dimension. */
  const openList = (c: EventClass, dm: Dimension) => {
    setCls(c);
    setDim(dm);
    setPage(0);
    scrollTo(listRef.current);
  };
  const context = driftContext(r);
  const count = (n: number, label: string, c: EventClass, dm: Dimension) =>
    n > 0 ? (
      <button className="link" onClick={() => openList(c, dm)}>
        <b>{fmt(n)}</b> {label}
      </button>
    ) : (
      <span>
        <b>0</b> {label}
      </span>
    );

  return (
    <main id="main" className="dr">
      <header className="dr-head">
        <div>
          <h1>{driftHeadline(r)}</h1>
          {context && <p className="dr-compare">{context.text}.</p>}
          <p className="meta">
            Rates are per 1,000 lines, so growth alone isn't erosion. Changes in brand-new code count as neutral.
            {context && (
              <>
                {" "}
                <span className="mono dr-commits" title="The two commits compared, for developers">
                  Commits {context.commits}
                </span>
              </>
            )}
          </p>
        </div>
        <CopyLinkButton />
      </header>

      <div className="dims">
        {d.verdicts.map((v) => (
          <section className="dim" key={v.dimension} aria-labelledby={`dim-${v.dimension}`}>
            <h2 id={`dim-${v.dimension}`}>
              {DIM[v.dimension]}
              <Verdict v={v.verdict} dim={v.dimension} bare />
            </h2>
            <p className="meta dim-rule">{verdictRule(v.verdict, d.band)}</p>
            <dl className="measures">
              {v.measures.map((m) => {
                const [name, unit, f] = MEASURE[m.name] ?? [m.name, m.unit, (x: number) => String(x)];
                return (
                  <div className="measure" key={m.name}>
                    <dt>
                      {name}
                      <span className="u">{unit}</span>
                    </dt>
                    <dd>
                      <span className="ba">
                        {f(m.before)}
                        <span aria-label="to">→</span>
                        {f(m.after)}
                      </span>
                      <span className={`pct ${m.trend}`}>
                        {pctChange(m.before, m.after)} · {m.trend}
                      </span>
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p className="cnt">
              <span className="cnt-l">Changes behind it:</span>
              {count(v.erosions, "erosions", "erosion", v.dimension)}
              {count(v.improvements, "improvements", "improvement", v.dimension)}
            </p>
          </section>
        ))}
      </div>

      <section className="dr-where" aria-labelledby="where-h" ref={mapRef}>
        <div className="dr-where-head">
          <h2 id="where-h">Where it changed</h2>
          <p className="meta" aria-live="polite">
            Today's module groups, marked with what changed since {when}.{" "}
            {picked ? (
              <>
                Showing <b>{eventText(picked)}</b>.{" "}
                <button className="link dr-clear" onClick={() => setPick(null)}>
                  <X size={12} aria-hidden="true" />
                  Clear (Esc)
                </button>
              </>
            ) : (
              "Pick a change below to find it on the map."
            )}
          </p>
        </div>
        <div className="dr-body">
          <div className="dr-map">
            <div className="map-canvas">
              <ReactFlowProvider>
                <SheetMap
                  repo={r}
                  diff
                  threshold={defaultThreshold(r)}
                  hideHub
                  focus={picked?.groups}
                  focusZoom={FOCUS_ZOOM}
                  pulseKey={pulseKey}
                  cardHint={false}
                  onSelect={(id) => id === null && setPick(null)}
                />
              </ReactFlowProvider>
            </div>
            <div className="map-key">
              <span>
                <span className="badge key ero">
                  <TriangleAlert size={10} aria-hidden="true" />
                </span>
                erosions in the group
              </span>
              <span>
                <span className="badge key imp">
                  <CircleCheck size={10} aria-hidden="true" />
                </span>
                improvements
              </span>
              <span>
                <svg width="28" height="10" aria-hidden="true">
                  <path d="M1 5h26" stroke="var(--edge)" strokeWidth="2" strokeDasharray="6 4" />
                </svg>
                new arrow
              </span>
              <span>
                <svg width="28" height="10" aria-hidden="true">
                  <path d="M1 5h26" stroke="var(--fault)" strokeWidth="2.5" />
                </svg>
                new arrows into a cycle
              </span>
              <span>growth in lines</span>
            </div>
          </div>
          <div className="dr-side">
            <Top3 list={d.erosions} title="Biggest erosions" cls="erosion" pick={pick} onPick={choose} />
            <Top3 list={d.improvements} title="Biggest improvements" cls="improvement" pick={pick} onPick={choose} />
          </div>
        </div>
      </section>

      <section className="ev" aria-labelledby="ev-h2" ref={listRef}>
        <div className="ev-tools">
          <h2 id="ev-h2">All changes</h2>
          <div className="seg" role="tablist" aria-label="Kind of change">
            {(["erosion", "improvement", "neutral"] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={cls === k}
                aria-controls="ev-list"
                onClick={() => {
                  setCls(k);
                  setPage(0);
                }}
              >
                {CLS_TAB[k]} <span className="mono">{fmt(listed[k].length)}</span>
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Dimension">
            {(
              [
                ["all", "Both"],
                ["structure", "Structure"],
                ["change_risk", "Change risk"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                aria-pressed={dim === k}
                onClick={() => {
                  setDim(k);
                  setPage(0);
                }}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <p className="meta ev-note">
          {fmt(rows.length)} {CLS_TAB[cls].toLowerCase()}
          {dim !== "all" ? ` in ${DIM[dim].toLowerCase()}` : ""}, biggest first. Rows with a{" "}
          <MapPin size={12} aria-label="pin" /> can be found on the map.
        </p>
        <table id="ev-list" role="tabpanel">
          <thead>
            <tr>
              <th scope="col">Change</th>
              {dim === "all" && <th scope="col">Dimension</th>}
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={2} className="meta">
                  No {CLS_TAB[cls].toLowerCase()} in {dim === "all" ? "either dimension" : DIM[dim].toLowerCase()}.
                </td>
              </tr>
            )}
            {shown.map((e) => (
              <tr key={e.id} className={pick === e.id ? "on" : ""}>
                <td className="break">
                  {onMap(e) ? (
                    <button
                      className="ev-row"
                      onClick={() => locate(e)}
                      aria-label={`${eventText(e)}: find on the map`}
                    >
                      <MapPin size={13} aria-hidden="true" className="pin" />
                      {eventText(e)}
                    </button>
                  ) : (
                    <span className="ev-row">{eventText(e)}</span>
                  )}
                  {e.newCode && <span className="chip">new code</span>}
                </td>
                {dim === "all" && (
                  <td>
                    <span className="dimtag">{DIM[e.dim]}</span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {pages > 1 && (
          <nav className="pager ev-pager" aria-label="Change list pages">
            <button
              type="button"
              className="btn xs"
              onClick={() => setPage(at - 1)}
              disabled={at === 0}
              aria-label="Previous page"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="mono pager-at" aria-live="polite">
              {at * PAGE + 1}–{Math.min(rows.length, at * PAGE + PAGE)} <span className="meta">of {rows.length}</span>
            </span>
            <button
              type="button"
              className="btn xs"
              onClick={() => setPage(at + 1)}
              disabled={at >= pages - 1}
              aria-label="Next page"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>
    </main>
  );
}
