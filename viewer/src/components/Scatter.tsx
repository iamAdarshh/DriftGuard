import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { fmt, langName } from "../lib/format";
import type { Hotspot, ScatterLang } from "../lib/types";

const W = 820;
const H = 470;
const PAD = { l: 64, r: 20, t: 20, b: 52 };
const TICKS = [0, 1, 3, 10, 30, 100, 300, 1000];
/** The hotspot rule's commit floor (analyzer: at least three commits in 12 months). */
const MIN_COMMITS = 3;

interface Props {
  lang: string;
  data: ScatterLang;
  hotspots: Hotspot[];
  selected: string | null;
  /** Finding number of each hotspot (its place in the Findings list). */
  rankOf: Map<string, number>;
  /** Shown in the caption when a group filter narrows the dots. */
  scope?: string;
  onPick: (h: Hotspot) => void;
  onOpen: (h: Hotspot) => void;
}

/**
 * Every file of one language: commits in the last 12 months against branches in its busiest method.
 * The shaded corner is the hotspot rule (top 10% on both, at least 3 commits), so the reader sees why a file qualifies.
 * Dots are buttons in finding order: Tab reaches the chart, arrow keys move between dots, Enter opens the finding.
 */
export function Scatter({ lang, data, hotspots, selected, rankOf, scope, onPick, onOpen }: Props) {
  const [hover, setHover] = useState<Hotspot | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const refs = useRef(new Map<string, SVGGElement>());
  const maxC = Math.max(...data.pts.map((p) => p[0]), 10);
  const maxB = Math.max(...data.pts.map((p) => p[1]), 10);
  const sx = (v: number) => PAD.l + (Math.log1p(v) / Math.log1p(maxC)) * (W - PAD.l - PAD.r);
  const sy = (v: number) => H - PAD.b - (Math.log1p(v) / Math.log1p(maxB)) * (H - PAD.t - PAD.b);
  const cut = data.cut;
  const rank = (h: Hotspot) => rankOf.get(h.id) ?? Number.MAX_SAFE_INTEGER;

  /** One dot per (commits, branches) point, so no file is drawn anywhere but its true position. Files that share a
      point are listed by that dot (tooltip, label, panel); points are ordered by their best finding number. */
  const points = useMemo(() => {
    const byKey = new Map<string, Hotspot[]>();
    for (const h of hotspots) {
      const k = `${h.commits}|${h.branches}`;
      byKey.set(k, [...(byKey.get(k) ?? []), h]);
    }
    const order = (h: Hotspot) => rankOf.get(h.id) ?? Number.MAX_SAFE_INTEGER;
    return [...byKey.values()]
      .map((files) => [...files].sort((a, b) => order(a) - order(b)))
      .sort((a, b) => order(a[0]) - order(b[0]));
  }, [hotspots, rankOf]);

  const keyOf = (files: Hotspot[]) => files[0].id;
  const selPoint = points.find((f) => f.some((h) => h.id === selected));
  const focusId = active ?? (selPoint ? keyOf(selPoint) : null) ?? (points[0] ? keyOf(points[0]) : null);
  const move = (e: KeyboardEvent<SVGGElement>, files: Hotspot[]) => {
    const h = files[0];
    const i = points.findIndex((f) => keyOf(f) === h.id);
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? i + 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? points.length - 1
              : null;
    if (e.key === "Enter") {
      e.preventDefault();
      onOpen(h);
    } else if (e.key === " ") {
      e.preventDefault();
      onPick(h);
    } else if (to != null) {
      e.preventDefault();
      const next = points[Math.max(0, Math.min(points.length - 1, to))];
      if (next) {
        setActive(keyOf(next));
        refs.current.get(keyOf(next))?.focus();
      }
    }
  };

  const xTicks = TICKS.filter((t) => t <= maxC);
  if (sx(maxC) - sx(xTicks[xTicks.length - 1] ?? 0) > 40) xTicks.push(maxC);
  const tip = hover ? points.find((f) => keyOf(f) === hover.id) : undefined;
  const label = (files: Hotspot[]) => {
    const h = files[0];
    const at = `${h.commits} commits, ${h.branches}-branch method`;
    if (files.length === 1) return `${h.name}, finding ${rankOf.get(h.id) ?? "?"}: ${at}`;
    return `${files.length} files at ${at}: ${files.map((f) => `${f.name} (finding ${rankOf.get(f.id) ?? "?"})`).join(", ")}`;
  };

  return (
    <figure className="scatter">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-labelledby={`sc-${lang}-t`}>
        <title id={`sc-${lang}-t`}>
          {`${fmt(data.files)} ${langName(lang)} files by commits and method branches; ${hotspots.length} hotspots shown. Arrow keys move between them, Enter opens one.`}
        </title>
        {cut.commits != null && cut.branches != null && (
          <g aria-hidden="true">
            <rect
              x={sx(cut.commits)}
              y={PAD.t}
              width={W - PAD.r - sx(cut.commits)}
              height={sy(cut.branches) - PAD.t}
              className="zone"
            />
            <text x={W - PAD.r - 8} y={PAD.t + 18} textAnchor="end" className="zone-t">
              Risky to change: top 10% on both
            </text>
            <line x1={sx(cut.commits)} x2={sx(cut.commits)} y1={PAD.t} y2={H - PAD.b} className="cut" />
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(cut.branches)} y2={sy(cut.branches)} className="cut" />
            <text x={sx(cut.commits) + 6} y={H - PAD.b - 8} className="cut-t">
              ≥ {cut.commits} commits{cut.commits <= MIN_COMMITS ? " (top 10%, also the minimum)" : ""}
            </text>
            <text x={PAD.l + 6} y={sy(cut.branches) - 6} className="cut-t">
              ≥ {cut.branches} branches
            </text>
          </g>
        )}
        <g aria-hidden="true">
          {xTicks.map((t) => (
            <g key={`x${t}`}>
              <line x1={sx(t)} x2={sx(t)} y1={H - PAD.b} y2={H - PAD.b + 5} className="axis" />
              <text x={sx(t)} y={H - PAD.b + 20} textAnchor="middle" className="tick">
                {t}
              </text>
            </g>
          ))}
          {TICKS.filter((t) => t <= maxB).map((t) => (
            <g key={`y${t}`}>
              <line x1={PAD.l - 5} x2={PAD.l} y1={sy(t)} y2={sy(t)} className="axis" />
              <text x={PAD.l - 10} y={sy(t) + 4} textAnchor="end" className="tick">
                {t}
              </text>
            </g>
          ))}
          <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="axis" />
          <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={H - PAD.b} className="axis" />
          <text x={(W + PAD.l) / 2} y={H - 10} textAnchor="middle" className="ax-t">
            Commits touching the file, last 12 months
          </text>
          <text transform={`translate(18 ${(H - PAD.b) / 2}) rotate(-90)`} textAnchor="middle" className="ax-t">
            Branches in its busiest method
          </text>
          {data.pts.map(([c, b, n]) => (
            <rect
              key={`${c}-${b}`}
              x={sx(c) - 2.5}
              y={sy(b) - 2.5}
              width={5}
              height={5}
              className="bg-pt"
              style={{ opacity: Math.min(0.85, 0.18 + Math.log10(n) / 2.5) }}
            />
          ))}
        </g>
        <g>
          {/* Plain dots first, Top-5 badges last, so the badges stay on top. Bigger dots hold several files. */}
          {[...points.filter((f) => f[0].rank == null), ...points.filter((f) => f[0].rank != null)].map((files) => {
            const h = files[0];
            const on = files.some((f) => f.id === selected);
            const r0 = Math.min(9, 4.5 + 1.6 * Math.sqrt(files.length - 1));
            return (
              <g
                key={h.id}
                ref={(el) => {
                  if (el) refs.current.set(h.id, el);
                  else refs.current.delete(h.id);
                }}
                className={`pt ${h.rank != null ? "rank-pt" : "hs-pt"} ${on ? "on" : ""}`}
                transform={`translate(${sx(h.commits)} ${sy(h.branches)})`}
                role="button"
                tabIndex={h.id === focusId ? 0 : -1}
                aria-label={label(files)}
                aria-pressed={on}
                onClick={() => onPick(on ? (files.find((f) => f.id === selected) ?? h) : h)}
                onDoubleClick={() => onOpen(h)}
                onKeyDown={(e) => move(e, files)}
                onMouseEnter={() => setHover(h)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => {
                  setActive(h.id);
                  setHover(h);
                }}
                onBlur={() => setHover(null)}
              >
                {h.rank != null ? (
                  <>
                    {on && <circle r={16} className="ring" />}
                    <circle r={12} />
                    <text y={4.5} textAnchor="middle">
                      {h.rank}
                    </text>
                  </>
                ) : (
                  <circle r={on ? r0 + 2.5 : r0} />
                )}
              </g>
            );
          })}
        </g>
      </svg>
      {tip && (
        <div
          className="sc-tip"
          role="presentation"
          style={{ left: `${(sx(tip[0].commits) / W) * 100}%`, top: `${(sy(tip[0].branches) / H) * 100}%` }}
        >
          {tip.slice(0, 3).map((f) => (
            <span key={f.id}>
              <b className="mono">{f.name}</b> · finding {rank(f)}
            </span>
          ))}
          <span className="sc-tip-at">
            {tip.length > 3 ? `+${tip.length - 3} more · ` : ""}
            {tip[0].commits} commits · {tip[0].branches}-branch method
          </span>
        </div>
      )}
      <figcaption className="meta">
        Grey squares are all {fmt(data.files)} {langName(lang)} files; darker means more files at that point. Dots are
        the {hotspots.length} files that are risky to change{scope ? ` in ${scope}` : ""}; a bigger dot holds several
        files with the same numbers. Both axes are logarithmic.
      </figcaption>
    </figure>
  );
}
