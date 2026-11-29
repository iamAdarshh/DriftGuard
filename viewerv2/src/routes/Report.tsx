import { Printer, Sparkles } from "lucide-react";
import { VerdictCards } from "../components/VerdictCards";
import {
  TYPE,
  driftContext,
  driftHeadline,
  factLine,
  fixTitle,
  fmt,
  fmtDate,
  langName,
  repoName,
  short,
  since,
  totalLines,
} from "../lib/format";
import { useEffect } from "react";
import type { Guidance } from "../lib/onboarding";
import { repoHref } from "../lib/route";
import type { Repo, TopFinding } from "../lib/types";

/** The summary cites findings as `[finding-id]` after each claim; pair every claim with its finding number and
    read them in finding order (claims without a citation keep their place at the end). */
function summaryParts(r: Repo): { text: string; t: TopFinding | null }[] {
  const bits = r.summary?.text.split(/\s*\[([^\]]+)\]\s*/) ?? [];
  const out: { text: string; t: TopFinding | null }[] = [];
  for (let i = 0; i < bits.length; i += 2) {
    const text = bits[i].trim();
    if (text) out.push({ text, t: r.top.find((x) => x.id === bits[i + 1]) ?? null });
  }
  return out.sort((a, b) => (a.t?.rank ?? 99) - (b.t?.rank ?? 99));
}

/** Where a finding's code lives: the file of the class itself, not the file a piece of evidence was found in. */
function codeAt(t: TopFinding): string {
  const first = t.evidence[0];
  // A cycle spans modules: point at the file of its first witness edge.
  if (t.type === "dependency_cycle" && first) return `${first.file}:${first.start}`;
  if (t.path) return first && first.file === t.path ? `${t.path}:${first.start}` : t.path;
  return first ? `${first.file}:${first.start}` : "";
}

const PROFILE_FIELDS = [
  ["domainNotes", "Domain notes"],
  ["suggestedRules", "Suggested rules"],
  ["reviewFocus", "Review focus"],
] as const;
const COST_SYMBOL = { EUR: "€", USD: "$" };

export function Report({ r, profile, message }: { r: Repo; profile?: Guidance; message?: string }) {
  useEffect(() => {
    if (location.hash.includes("at=ledger")) document.getElementById("ledger")?.scrollIntoView({ block: "start" });
  }, []);
  const costs = new Map<keyof typeof COST_SYMBOL, number>();
  for (const { cost, currency = "EUR" } of r.ledger) {
    if (cost != null) costs.set(currency, (costs.get(currency) ?? 0) + cost);
  }
  const totals = [...costs].map(([currency, cost]) => `${COST_SYMBOL[currency]}${cost.toFixed(3)}`);
  return (
    <main id="main" className="rp">
      <header className="rp-head">
        <div>
          <h1>{repoName(r)} maintainability report</h1>
          <p className="meta">
            Code as of {fmtDate(r.committed) ?? "the analysed commit"}{" "}
            <span className="mono rp-sha" title="The analysed commit, for developers">
              · commit {short(r.sha)}
            </span>
            {profile ? " · with an approved review profile" : ""}
          </p>
        </div>
        <button className="btn" onClick={() => print()}>
          <Printer size={14} aria-hidden="true" />
          Print
        </button>
      </header>
      {profile && (
        <div className="rp-profile">
          <details>
            <summary>Approved review profile</summary>
            <p className="meta">This guidance is for the AI judgement and summary.</p>
            <dl>
              {PROFILE_FIELDS.filter(([field]) => profile[field].length > 0).map(([field, label]) => (
                <div key={field}>
                  <dt>{label}</dt>
                  <dd>
                    <ul>
                      {profile[field].map((note, index) => (
                        <li key={index}>{note}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
          {message && (
            <p className="meta" role="status">
              {message}
            </p>
          )}
          <a href={repoHref({ id: r.id }, "/report")}>Open default report</a>
        </div>
      )}
      <p className="rp-lead">{driftHeadline(r)}</p>
      <dl className="rp-keys">
        <div>
          <dt>Lines analysed</dt>
          <dd className="mono">{fmt(totalLines(r))}</dd>
        </div>
        <div>
          <dt>Findings</dt>
          <dd className="mono">{fmt(r.findingTotal)}</dd>
        </div>
        <div>
          <dt>Files risky to change</dt>
          <dd className="mono">{fmt(r.hotspots.length)}</dd>
        </div>
        <div>
          <dt>Identical runs</dt>
          <dd className="mono">{r.stability ? `${r.stability.identical}/${r.stability.runs}` : "–"}</dd>
        </div>
      </dl>

      <h2>Top 5 findings</h2>
      {r.top.length ? (
        <>
          <p className="meta rp-note">Measured and ranked by the analyzer: change activity and structural exposure.</p>
          <ol className="rf">
            {r.top.map((t) => (
              <li key={t.rank}>
                <span className={`badge sm ${t.type === "project_rule" ? "rule" : ""}`} aria-hidden="true">
                  {t.rank}
                </span>
                <div>
                  <a href={repoHref(r, `/finding/${t.rank}`)} aria-label={`Finding ${t.rank}: ${fixTitle(t)}`}>
                    <b>{fixTitle(t)}</b>
                  </a>
                  <div className="meta">
                    {TYPE[t.type]} · {factLine(t)}
                  </div>
                  <div className="meta mono path">{codeAt(t)}</div>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="meta">No ranked findings in this run.</p>
      )}

      <h2>Since {since(r) ?? "the baseline"}</h2>
      {r.drift ? (
        <>
          <p className="meta rp-note">
            {driftContext(r)?.text}. <a href={repoHref(r, "/drift")}>Open the drift view</a> for where it changed.
          </p>
          <VerdictCards r={r} />
        </>
      ) : (
        <p className="meta">No earlier snapshot to compare with.</p>
      )}

      <h2>
        Summary
        {r.summary && (
          <span className="llm-tag">
            <Sparkles size={12} aria-hidden="true" />
            LLM summary
          </span>
        )}
      </h2>
      {r.summary ? (
        <div className="judge rp-summary">
          {summaryParts(r).map(({ text, t }, i) => (
            <p key={i} className="rp-sum-p">
              {t ? (
                <a className="chip cite" href={repoHref(r, `/finding/${t.rank}`)} title={fixTitle(t)}>
                  Finding {t.rank}
                </a>
              ) : (
                <span />
              )}
              <span>{text}</span>
            </p>
          ))}
          <p className="judge-by">
            Written by <span className="mono">{r.summary.model}</span> from the five findings above; it adds no findings
            of its own.
          </p>
        </div>
      ) : (
        <p className="meta">No LLM summary for this run. The ranked findings above stand on their own.</p>
      )}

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
            <th scope="row">Files risky to change (hotspots)</th>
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
                      <td>{e.purpose === "summary" ? "Summary" : t ? `Finding ${t.rank}` : e.purpose}</td>
                      <td className="mono">{e.model}</td>
                      <td className="num mono">
                        {fmt(e.in)} / {fmt(e.out)}
                      </td>
                      <td className="num mono">
                        {e.cost == null ? "–" : `${COST_SYMBOL[e.currency ?? "EUR"]}${e.cost.toFixed(3)}`}
                      </td>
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
                  <td className="num mono">{totals.join(" + ") || "–"}</td>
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
