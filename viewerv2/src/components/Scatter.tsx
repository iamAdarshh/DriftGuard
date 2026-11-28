import { useMemo, useState } from "react";
import { fmt, langName } from "../lib/format";
import type { Hotspot, ScatterLang } from "../lib/types";

const W = 820;
const H = 470;
const PAD = { l: 64, r: 20, t: 20, b: 52 };
const TICKS = [0, 1, 3, 10, 30, 100, 300, 1000];

interface Props {
  lang: string;
  data: ScatterLang;
  hotspots: Hotspot[];
  selected: string | null;
  onPick: (h: Hotspot) => void;
}

/**
 * Every file of one language: commits in the last 12 months against branches in its busiest method.
 * The shaded corner is the hotspot rule (top 10% on both, at least 3 commits), so the reader sees why a file qualifies.
 */
export function Scatter({ lang, data, hotspots, selected, onPick }: Props) {
  const [hover, setHover] = useState<Hotspot | null>(null);
  const maxC = Math.max(...data.pts.map((p) => p[0]), 10);
  const maxB = Math.max(...data.pts.map((p) => p[1]), 10);
  const sx = (v: number) => PAD.l + (Math.log1p(v) / Math.log1p(maxC)) * (W - PAD.l - PAD.r);
  const sy = (v: number) => H - PAD.b - (Math.log1p(v) / Math.log1p(maxB)) * (H - PAD.t - PAD.b);
  const cut = data.cut;
  const top = useMemo(() => hotspots.filter((h) => h.rank != null), [hotspots]);
  const shown = hover ?? hotspots.find((h) => h.id === selected) ?? null;

  return (
    <figure className="scatter">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`sc-${lang}-t`}>
        <title id={`sc-${lang}-t`}>
          {`${fmt(data.files)} ${langName(lang)} files by commits and method branches; ${cut.count} hotspots in the shaded corner.`}
        </title>
        {cut.commits != null && cut.branches != null && (
          <g>
            <rect
              x={sx(cut.commits)}
              y={PAD.t}
              width={W - PAD.r - sx(cut.commits)}
              height={sy(cut.branches) - PAD.t}
              className="zone"
            />
            <text x={W - PAD.r - 8} y={PAD.t + 18} textAnchor="end" className="zone-t">
              Hotspots: top 10% on both
            </text>
            <line x1={sx(cut.commits)} x2={sx(cut.commits)} y1={PAD.t} y2={H - PAD.b} className="cut" />
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(cut.branches)} y2={sy(cut.branches)} className="cut" />
            <text x={sx(cut.commits) + 6} y={H - PAD.b - 8} className="cut-t">
              ≥ {cut.commits} commits
            </text>
            <text x={PAD.l + 6} y={sy(cut.branches) - 6} className="cut-t">
              ≥ {cut.branches} branches
            </text>
          </g>
        )}
        {TICKS.filter((t) => t <= maxC).map((t) => (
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
        <g aria-hidden="true">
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
          {hotspots.map((h) => (
            <circle
              key={h.id}
              cx={sx(h.commits)}
              cy={sy(h.branches)}
              r={h.id === selected ? 7 : 4.5}
              className={`hs-pt ${h.id === selected ? "on" : ""}`}
              onMouseEnter={() => setHover(h)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onPick(h)}
            >
              <title>{`${h.name}: ${h.commits} commits, ${h.branches} branches`}</title>
            </circle>
          ))}
          {top.map((h) => (
            <g key={`r${h.id}`} className="rank-pt" onClick={() => onPick(h)}>
              <circle cx={sx(h.commits)} cy={sy(h.branches)} r={12} />
              <text x={sx(h.commits)} y={sy(h.branches) + 4.5} textAnchor="middle">
                {h.rank}
              </text>
            </g>
          ))}
        </g>
      </svg>
      <figcaption className="meta" aria-live="polite">
        {shown ? (
          <>
            <b className="mono">{shown.name}</b> · {shown.commits} commits · {shown.branches}-branch method ·{" "}
            {fmt(shown.churn)} lines changed
          </>
        ) : (
          <>
            Grey squares are all {fmt(data.files)} {langName(lang)} files; darker means more files at that point. Dots
            are the {cut.count} hotspots. Both axes are logarithmic.
          </>
        )}
      </figcaption>
    </figure>
  );
}
