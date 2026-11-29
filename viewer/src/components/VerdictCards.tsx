import { DIM, MEASURE, fmt, pctChange, verdictRule } from "../lib/format";
import type { Dimension, EventClass, Repo } from "../lib/types";
import { Verdict } from "./bits";

/**
 * The two drift verdict cards (Structure, Change risk): the analyzer's rule, each measure before → after with its
 * % change, and the changes behind it. Shared by the Drift page and the Report so both say the same thing.
 * With `onCount`, the counts open a list (Drift); without it they are plain text (Report, print).
 */
export function VerdictCards({ r, onCount }: { r: Repo; onCount?: (cls: EventClass, dim: Dimension) => void }) {
  const d = r.drift;
  if (!d) return null;
  const count = (n: number, label: string, cls: EventClass, dim: Dimension) =>
    onCount && n > 0 ? (
      <button className="link" onClick={() => onCount(cls, dim)}>
        <b>{fmt(n)}</b> {label}
      </button>
    ) : (
      <span>
        <b>{fmt(n)}</b> {label}
      </span>
    );
  return (
    <div className="dims">
      {d.verdicts.map((v) => (
        <section className="dim" key={v.dimension} aria-labelledby={`dim-${v.dimension}`}>
          <h3 id={`dim-${v.dimension}`}>
            {DIM[v.dimension]}
            <Verdict v={v.verdict} dim={v.dimension} bare />
          </h3>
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
  );
}
