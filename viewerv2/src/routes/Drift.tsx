import { ReactFlowProvider } from "@xyflow/react";
import { CircleCheck, Copy, Minus, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { SheetMap } from "../components/SheetMap";
import { Placeholder, Verdict } from "../components/bits";
import { DIM, MEASURE, eventText, fmt, reduced, short, totalLines } from "../lib/format";
import { defaultThreshold } from "../lib/graph";
import { copyLink } from "../lib/route";
import type { DriftEvent, EventClass, Repo } from "../lib/types";

const CLS_ICON: Record<EventClass, LucideIcon> = { erosion: TriangleAlert, improvement: CircleCheck, neutral: Minus };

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
      <h2>
        <Icon size={16} aria-hidden="true" />
        {title}
      </h2>
      {list.length === 0 ? (
        <p className="meta">None measured.</p>
      ) : (
        <ol>
          {list.slice(0, 3).map((e, i) => (
            <li key={e.id}>
              <button aria-pressed={pick === e.id} onClick={() => onPick(e)}>
                <span className="mono n">{i + 1}</span>
                <span>
                  <span className="t">{eventText(e)}</span>
                  <span className="ba">
                    {DIM[e.dim]}
                    {e.groups.length > 0 && ` · ${e.groups.length} group${e.groups.length > 1 ? "s" : ""}`}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function Drift({ r }: { r: Repo }) {
  const d = r.drift;
  const [cls, setCls] = useState<"all" | EventClass>("all");
  const [dim, setDim] = useState<"all" | "structure" | "change_risk">("all");
  const [pick, setPick] = useState<string | null>(null);
  const [pulseKey, setPulseKey] = useState(0);
  if (!d)
    return (
      <main id="main" className="dr">
        <p>No March 2025 snapshot for this repository yet. Run the analyzer's compare command to add one.</p>
      </main>
    );
  const all = [...d.erosions, ...d.improvements, ...d.neutral];
  const rows = all.filter((e) => (cls === "all" || e.cls === cls) && (dim === "all" || e.dim === dim));
  const picked = all.find((e) => e.id === pick);
  const choose = (e: DriftEvent) => {
    setPick(e.id);
    setPulseKey((k) => k + 1);
  };

  return (
    <main id="main" className="dr">
      <header className="dr-head">
        <div>
          <h1>
            Since March 2025
          </h1>
          <p className="meta">
            Comparing <span className="mono">{r.preSha ? short(r.preSha) : "–"}</span> ({fmt(r.pre?.lines)} lines) with{" "}
            <span className="mono">{short(r.sha)}</span> ({fmt(totalLines(r))} lines). Rates are per size, so growth
            alone doesn't count as erosion. Changes in brand-new code count as neutral.
          </p>
        </div>
        <button className="btn" onClick={copyLink}>
          <Copy size={14} aria-hidden="true" />
          Copy link
        </button>
      </header>

      <div className="dims">
        {d.verdicts.map((v) => (
          <section className="dim" key={v.dimension} aria-labelledby={`dim-${v.dimension}`}>
            <h2 id={`dim-${v.dimension}`}>
              {DIM[v.dimension]}
              <Verdict v={v.verdict} dim={v.dimension} />
            </h2>
            {v.measures.map((m) => {
              const [name, unit, f] = MEASURE[m.name] ?? [m.name, m.unit, (x: number) => String(x)];
              return (
                <div className="measure" key={m.name}>
                  <span>{name}</span>
                  <span className="ba">
                    {f(m.before)}
                    <span aria-label="to">→</span>
                    {f(m.after)}
                  </span>
                  <span className="u">
                    {unit} · {m.trend}
                  </span>
                </div>
              );
            })}
            <div className="cnt">
              <span>
                <b>{v.erosions}</b> erosions
              </span>
              <span>
                <b>{v.improvements}</b> improvements
              </span>
            </div>
          </section>
        ))}
      </div>

      <div className="dr-body">
        <section className="dr-map" aria-label="Map of changes since March 2025">
          <div className="map-tools">
            <div className="map-crumb">
              <b>Today's groups</b>
              <span className="meta">{picked ? eventText(picked) : "pick a change to locate it"}</span>
            </div>
          </div>
          <div className="map-canvas">
            <ReactFlowProvider>
              <SheetMap
                repo={r}
                diff
                threshold={defaultThreshold(r)}
                hideHub
                focus={picked?.groups}
                pulseKey={pulseKey}
              />
            </ReactFlowProvider>
          </div>
          <div className="map-key">
            <span>
              <span className="badge key ero">9</span>erosions
            </span>
            <span>
              <span className="badge key imp">2</span>improvements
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
            <span>+% = growth in lines</span>
          </div>
        </section>
        <div className="dr-side">
          <Top3 list={d.erosions} title="Biggest erosions" cls="erosion" pick={pick} onPick={choose} />
          <Top3 list={d.improvements} title="Biggest improvements" cls="improvement" pick={pick} onPick={choose} />
          <Placeholder
            title="LLM reading of the drift · placeholder"
            body="Whether these changes look deliberate (a planned split, a new feature area) or like erosion. Written by the LLM over the measured events."
          />
        </div>
      </div>

      <section className="ev" aria-labelledby="ev-h2">
        <div className="ev-tools">
          <h2 id="ev-h2">All changes</h2>
          <div className="seg" role="group" aria-label="Filter by class">
            {(["all", "erosion", "improvement", "neutral"] as const).map((k) => (
              <button key={k} aria-pressed={cls === k} onClick={() => setCls(k)}>
                {k === "all" ? "All" : k[0].toUpperCase() + k.slice(1)}
                {k !== "all" && <span className="mono"> {d.counts[k] ?? 0}</span>}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label="Filter by dimension">
            {(
              [
                ["all", "Both"],
                ["structure", "Structure"],
                ["change_risk", "Change risk"],
              ] as const
            ).map(([k, l]) => (
              <button key={k} aria-pressed={dim === k} onClick={() => setDim(k)}>
                {l}
              </button>
            ))}
          </div>
          <span className="meta">
            Showing {rows.length} of the {all.length} most important
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Change</th>
              <th scope="col">Class</th>
              <th scope="col">Dimension</th>
              <th scope="col" className="num">
                Before
              </th>
              <th scope="col" className="num">
                After
              </th>
              <th scope="col">
                <span className="sr-only">Locate</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="meta">
                  No changes match these filters. Try “All”.
                </td>
              </tr>
            )}
            {rows.map((e) => {
              const Icon = CLS_ICON[e.cls];
              return (
                <tr key={e.id}>
                  <td className="break">
                    {eventText(e)}
                    {e.newCode && <span className="chip"> new code</span>}
                  </td>
                  <td>
                    <span className={`cls ${e.cls}`}>
                      <Icon size={13} aria-hidden="true" />
                      {e.cls}
                    </span>
                  </td>
                  <td>{DIM[e.dim]}</td>
                  <td className="num mono">{fmt(e.before)}</td>
                  <td className="num mono">{fmt(e.after)}</td>
                  <td>
                    {e.groups.length > 0 && (
                      <button
                        className="btn xs"
                        onClick={() => {
                          choose(e);
                          scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
                        }}
                      >
                        Locate
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </main>
  );
}
