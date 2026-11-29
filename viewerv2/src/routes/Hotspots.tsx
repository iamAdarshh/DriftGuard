import { ArrowRight, ExternalLink, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Scatter } from "../components/Scatter";
import { fmt, gname, groupMap, langName, pctText, repoName } from "../lib/format";
import { repoHref } from "../lib/route";
import type { Hotspot, Repo } from "../lib/types";

const PAGE = 20;

export function Hotspots({ r, q }: { r: Repo; q: URLSearchParams }) {
  const G = groupMap(r);
  const langs = Object.keys(r.scatter).sort((a, b) => r.scatter[b].cut.count - r.scatter[a].cut.count);
  const initial = r.hotspots.find((h) => h.id === q.get("file")) ?? null;
  const [lang, setLang] = useState(initial?.lang ?? langs[0]);
  const [group, setGroup] = useState<string>(q.get("group") ?? "all");
  const [all, setAll] = useState(false);
  const [sel, setSel] = useState<Hotspot | null>(initial);

  const inLang = useMemo(() => r.hotspots.filter((h) => h.lang === lang), [r, lang]);
  const rows = useMemo(() => r.hotspots.filter((h) => group === "all" || h.group === group), [r, group]);
  const groups = useMemo(() => {
    const c: Record<string, number> = {};
    for (const h of r.hotspots) if (h.group) c[h.group] = (c[h.group] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [r]);
  const files = Object.values(r.scatter).reduce((s, v) => s + v.files, 0);
  const pick = (h: Hotspot) => {
    setSel(h);
    if (h.lang !== lang) setLang(h.lang);
  };

  return (
    <main id="main" className="hs">
      <header className="hs-head">
        <h1>
          {fmt(r.hotspots.length)} of {fmt(files)} files are hotspots
        </h1>
        <p className="meta">
          A file is a hotspot when it is in the top 10% of its language for commits over the last 12 months <b>and</b>{" "}
          its busiest method is in the top 10% for branches, with at least three commits. Activity and complexity
          together make a change risky; neither alone does. Ranked by the average of the two percentiles, the same score
          the Top 5 uses.
        </p>
      </header>

      <div className="hs-body">
        <section className="hs-plot" aria-labelledby="plot-h">
          <div className="hs-tools">
            <h2 id="plot-h">Commits against complexity</h2>
            {langs.length > 1 && (
              <div className="seg" role="group" aria-label="Language">
                {langs.map((l) => (
                  <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
                    {langName(l)} <span className="mono">{r.scatter[l].cut.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Scatter lang={lang} data={r.scatter[lang]} hotspots={inLang} selected={sel?.id ?? null} onPick={pick} />
        </section>

        <aside className="hs-side" aria-live="polite" aria-label="Selected hotspot">
          {sel ? (
            <div className="sel">
              <div className="drawer-h">
                <h2 className="lbl">Selected hotspot</h2>
                <button className="icon-btn" onClick={() => setSel(null)} aria-label="Clear selection">
                  <X size={16} />
                </button>
              </div>
              <h3 className="mono break">{sel.name}</h3>
              <p className="meta mono path">{sel.path}</p>
              <dl className="kv">
                <dt>Commits, 12 months</dt>
                <dd>{fmt(sel.commits)}</dd>
                <dt>Branches in busiest method</dt>
                <dd>{fmt(sel.branches)}</dd>
                <dt>Lines changed</dt>
                <dd>{fmt(sel.churn)}</dd>
                <dt>Activity</dt>
                <dd>{pctText(sel.act)}</dd>
                <dt>Complexity</dt>
                <dd>{pctText(sel.exp)}</dd>
                {sel.group && G[sel.group] && (
                  <>
                    <dt>Group</dt>
                    <dd>{gname(G[sel.group])}</dd>
                  </>
                )}
              </dl>
              <div className="drawer-actions">
                {sel.rank != null && (
                  <a className="btn primary" href={repoHref(r, `/finding/${sel.rank}`)}>
                    Fix {sel.rank}: open evidence <ArrowRight size={14} aria-hidden="true" />
                  </a>
                )}
                {sel.path && (
                  <a className="btn" href={`${r.url}/blob/${r.sha}/${sel.path}`} target="_blank" rel="noopener">
                    View file <ExternalLink size={13} aria-hidden="true" />
                  </a>
                )}
              </div>
              {sel.rank == null ? (
                <p className="meta note">
                  Only the Top 5 get an LLM judgement. Outside them, the measured facts above are the whole story.
                </p>
              ) : (
                (() => {
                  const j = r.top.find((t) => t.rank === sel.rank)?.judgement;
                  return j ? (
                    <p className="meta note">
                      Judged as fix {sel.rank}
                      {j.effort ? `, ${j.effort} effort` : ""}. The interpretation is on its evidence page.
                    </p>
                  ) : null;
                })()
              )}
            </div>
          ) : (
            <div className="sel">
              <h2 className="lbl">How to read it</h2>
              <ul className="howto">
                <li>Each dot is a hotspot; numbered dots are in the Top 5 to fix first.</li>
                <li>Further right means touched more often; higher means a more branch-heavy method.</li>
                <li>Click a dot or a table row to see its numbers and open it.</li>
              </ul>
            </div>
          )}
        </aside>
      </div>

      <section className="hs-table" aria-labelledby="tbl-h">
        <div className="ev-tools">
          <h2 id="tbl-h">Ranked hotspots</h2>
          <label className="select">
            Group
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="all">All groups ({r.hotspots.length})</option>
              {groups.map(([id, n]) => (
                <option key={id} value={id}>
                  {G[id] ? gname(G[id]) : id} ({n})
                </option>
              ))}
            </select>
          </label>
          <span className="meta">
            Showing {Math.min(all ? rows.length : PAGE, rows.length)} of {rows.length}
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">File</th>
              <th scope="col">Group</th>
              <th scope="col" className="num">
                Commits
              </th>
              <th scope="col" className="num">
                Branches
              </th>
              <th scope="col" className="num">
                Lines changed
              </th>
              <th scope="col" className="num">
                Score
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="meta">
                  No hotspots in this group. Pick “All groups”.
                </td>
              </tr>
            )}
            {(all ? rows : rows.slice(0, PAGE)).map((h, i) => (
              <tr key={h.id} aria-selected={sel?.id === h.id} className={sel?.id === h.id ? "on" : ""}>
                <td className="mono">{h.rank ? <span className="badge sm">{h.rank}</span> : i + 1}</td>
                <td>
                  <button className="link mono break" onClick={() => pick(h)}>
                    {h.name}
                  </button>
                </td>
                <td>{h.group && G[h.group] ? gname(G[h.group]) : "–"}</td>
                <td className="num mono">{fmt(h.commits)}</td>
                <td className="num mono">{fmt(h.branches)}</td>
                <td className="num mono">{fmt(h.churn)}</td>
                <td className="num mono">{(h.score * 100).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > PAGE && (
          <button className="btn more" onClick={() => setAll((v) => !v)}>
            {all ? `Show the first ${PAGE}` : `Show all ${rows.length} hotspots in ${repoName(r)}`}
          </button>
        )}
      </section>
    </main>
  );
}
