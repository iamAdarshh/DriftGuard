import { Printer, Sparkles } from "lucide-react";
import { Verdict, VerdictPair } from "../components/bits";
import {
  DIM,
  LABEL,
  TYPE,
  factLine,
  fixTitle,
  fmt,
  langName,
  repoName,
  short,
  totalLines,
  since,
  driftHeadline,
} from "../lib/format";
import { useEffect } from "react";
import type { Repo, TopFinding } from "../lib/types";

/** The summary cites findings as `[finding-id]` after each claim; pair every claim with its fix number. */
function summaryParts(r: Repo): { text: string; t: TopFinding | null }[] {
  const bits = r.summary?.text.split(/\s*\[([^\]]+)\]\s*/) ?? [];
  const out: { text: string; t: TopFinding | null }[] = [];
  for (let i = 0; i < bits.length; i += 2) {
    const text = bits[i].trim();
    if (text) out.push({ text, t: r.top.find((x) => x.id === bits[i + 1]) ?? null });
  }
  return out;
}

export function Report({ r }: { r: Repo }) {
  useEffect(() => {
    if (location.hash.includes("at=ledger")) document.getElementById("ledger")?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <main id="main" className="rp">
      <header className="rp-head">
        <div>
          <h1>
            {repoName(r)} at <span className="mono">{short(r.sha)}</span>
          </h1>
          <p className="meta">Maintainability report, ready to print or share.</p>
        </div>
        <button className="btn" onClick={() => print()}>
          <Printer size={14} aria-hidden="true" />
          Print
        </button>
      </header>
      <p className="rp-lead">
        {r.drift ? <VerdictPair r={r} /> : <span className="meta">No earlier snapshot to compare with.</span>}
      </p>

      <h2>Summary</h2>
      {r.summary ? (
        <div className="judge rp-summary">
          <p className="judge-by">
            <Sparkles size={14} aria-hidden="true" />
            LLM summary · <span className="mono">{r.summary.model}</span>
          </p>
          {summaryParts(r).map(({ text, t }, i) => (
            <p key={i} className="rp-sum-p">
              {t ? (
                <a className="chip cite" href={`#/${r.id}/finding/${t.rank}`} title={fixTitle(t)}>
                  Fix {t.rank}
                </a>
              ) : (
                <span />
              )}
              <span>{text}</span>
            </p>
          ))}
        </div>
      ) : (
        <p className="meta">No LLM summary for this run. The ranked findings below stand on their own.</p>
      )}

      <h2>Fix first</h2>
      <ol className="rf">
        {r.top.map((t) => {
          const last = t.evidence[t.evidence.length - 1];
          return (
            <li key={t.rank}>
              <a href={`#/${r.id}/finding/${t.rank}`}>
                <b>{t.title}</b>
              </a>
              <div className="meta">
                {TYPE[t.type]} · {LABEL[t.label] ?? t.label} · {factLine(t)}
              </div>
              <div className="meta mono path">
                {last.file}:{last.start}
              </div>
            </li>
          );
        })}
      </ol>

      <h2>Since {since(r) ?? "the baseline"}</h2>
      <p className="meta">{driftHeadline(r)}</p>
      <table>
        <tbody>
          {(r.drift?.verdicts ?? []).map((v) => (
            <tr key={v.dimension}>
              <th scope="row">{DIM[v.dimension]}</th>
              <td>
                <Verdict v={v.verdict} dim={v.dimension} />
              </td>
              <td className="num mono">
                {v.erosions} erosions · {v.improvements} improvements
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Method and numbers</h2>
      <table>
        <tbody>
          <tr>
            <th scope="row">Lines analysed</th>
            <td className="num mono">{fmt(totalLines(r))}</td>
          </tr>
          {r.coverage.map((c) => (
            <tr key={c.language}>
              <th scope="row">
                References resolved, {langName(c.language)} (target {Math.round(c.target * 100)}%)
              </th>
              <td className="num mono">{(c.ratio * 100).toFixed(1)}%</td>
            </tr>
          ))}
          <tr>
            <th scope="row">Commits in the 12-month window</th>
            <td className="num mono">{fmt(r.history.commits)}</td>
          </tr>
          <tr>
            <th scope="row">Hotspots</th>
            <td className="num mono">{fmt(r.hotspots.length)}</td>
          </tr>
          <tr>
            <th scope="row">Identical runs</th>
            <td className="num mono">{r.stability ? `${r.stability.identical}/${r.stability.runs}` : "–"}</td>
          </tr>
          <tr>
            <th scope="row">Analysis time</th>
            <td className="num mono">{Math.round(r.seconds)} s</td>
          </tr>
        </tbody>
      </table>

      <h2 id="ledger">AI ledger</h2>
      {r.ledger.length ? (
        <>
          <p className="meta">Stages 1 to 5 make no LLM calls. These are the judge's calls for this run.</p>
          <div className="ledger-wrap" tabIndex={0} role="region" aria-label="AI ledger">
            <table className="ledger">
              <thead>
                <tr>
                  <th scope="col">Purpose</th>
                  <th scope="col">Model</th>
                  <th scope="col" className="num">
                    Tokens in / out
                  </th>
                  <th scope="col" className="num">
                    Cost
                  </th>
                  <th scope="col">Cache</th>
                </tr>
              </thead>
              <tbody>
                {r.ledger.map((e, i) => {
                  const t = e.findingId ? r.top.find((x) => x.id === e.findingId) : null;
                  return (
                    <tr key={i}>
                      <td>{e.purpose === "summary" ? "Summary" : t ? `Judge #${t.rank}` : e.purpose}</td>
                      <td className="mono">{e.model}</td>
                      <td className="num mono">
                        {fmt(e.in)} / {fmt(e.out)}
                      </td>
                      <td className="num mono">€{e.cost.toFixed(3)}</td>
                      <td>{e.cached ? "hit" : "new call"}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    Total
                  </th>
                  <td className="num mono">€{r.ledger.reduce((a, e) => a + e.cost, 0).toFixed(3)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      ) : (
        <p className="meta">No LLM calls for this run. Stages 1 to 5 make none.</p>
      )}
    </main>
  );
}
