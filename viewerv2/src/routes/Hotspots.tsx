import { ArrowRight, ExternalLink, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Scatter } from "../components/Scatter";
import { fmt, gname, groupMap, langName, topText } from "../lib/format";
import { go } from "../lib/route";
import type { Hotspot, Repo } from "../lib/types";

/** Below this width the chart is too small to read or tap, so the list twin takes its place (DESIGN §8). */
const NARROW = "(max-width: 760px)";

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return narrow;
}

/**
 * Files that are risky to change (the analyzer's "hotspots"): the chart shows every file of one language by commits
 * and method branches, with the rule drawn on it. Each dot opens its finding; a list twin carries the same selection
 * for keyboard, screen-reader and phone use (DESIGN §7).
 */
export function Hotspots({ r, q }: { r: Repo; q: URLSearchParams }) {
  const G = groupMap(r);
  const narrow = useNarrow();
  const langs = Object.keys(r.scatter)
    .filter((l) => r.scatter[l].cut.count > 0)
    .sort((a, b) => r.scatter[b].cut.count - r.scatter[a].cut.count);
  /** Finding number of every hotspot: its position in Findings (Top 5, then the rest). */
  const rankOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of [...r.top, ...r.rest]) m.set(t.id, t.rank);
    return m;
  }, [r]);
  const initial = r.hotspots.find((h) => h.id === q.get("file")) ?? null;
  // Open on the language that holds the best-ranked hotspot, so the Top-5 badges are visible first.
  const bestLang = [...r.hotspots].filter((h) => h.rank != null).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))[0]?.lang;
  const qLang = q.get("lang");
  const [lang, setLang] = useState(
    initial?.lang ?? (qLang && langs.includes(qLang) ? qLang : (bestLang ?? langs[0] ?? "")),
  );
  const [group, setGroup] = useState<string>(q.get("group") ?? "all");
  const [sel, setSel] = useState<Hotspot | null>(initial);
  const [listOpen, setListOpen] = useState(false);
  const side = useRef<HTMLElement>(null);

  const inLang = useMemo(
    () => r.hotspots.filter((h) => h.lang === lang && (group === "all" || h.group === group)),
    [r, lang, group],
  );
  const listed = useMemo(
    () => [...inLang].sort((a, b) => (rankOf.get(a.id) ?? 1e9) - (rankOf.get(b.id) ?? 1e9)),
    [inLang, rankOf],
  );
  /** Only groups with hotspots in the current language, counted for that language. */
  const groups = useMemo(() => {
    const c: Record<string, number> = {};
    for (const h of r.hotspots) if (h.lang === lang && h.group) c[h.group] = (c[h.group] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [r, lang]);
  const langCount = r.hotspots.filter((h) => h.lang === lang).length;
  const files = Object.values(r.scatter).reduce((s, v) => s + v.files, 0);
  const groupLabel = group !== "all" && G[group] ? gname(G[group]) : undefined;

  const pick = (h: Hotspot) => setSel(h);
  const open = (h: Hotspot) => {
    const n = rankOf.get(h.id);
    if (n != null) go(`#/${r.id}/finding/${n}`);
  };
  // A selection never outlives the filter that hides it, so the panel can't contradict the chart.
  const changeLang = (l: string) => {
    setLang(l);
    if (sel && sel.lang !== l) setSel(null);
    if (group !== "all" && !r.hotspots.some((h) => h.lang === l && h.group === group)) setGroup("all");
  };
  const changeGroup = (g: string) => {
    setGroup(g);
    if (sel && g !== "all" && sel.group !== g) setSel(null);
  };

  // The selected dot, group and language live in the URL, so a reload, Back from its finding page or a shared link
  // shows the same chart. replaceState: no extra history steps, and no hashchange to re-render the route.
  useEffect(() => {
    if (!lang) return;
    const p = new URLSearchParams({ lang, group });
    if (sel) p.set("file", sel.id);
    const hash = `#/${r.id}/hotspots?${p.toString()}`;
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
  }, [r.id, sel, group, lang]);

  // Esc clears the selection, unless a form control is handling the key.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !sel) return;
      if (document.activeElement?.closest("input, select, textarea, dialog")) return;
      setSel(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [sel]);

  // On a phone the panel sits below the list; bring it into view when something is picked.
  useEffect(() => {
    if (sel && narrow) side.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [sel, narrow]);

  const selRank = sel ? rankOf.get(sel.id) : undefined;
  const selTop = sel ? r.top.find((t) => t.id === sel.id) : undefined;
  /** Files drawn under the same dot as the selection (same commits and branches). */
  const sameDot = sel
    ? listed.filter((h) => h.id !== sel.id && h.commits === sel.commits && h.branches === sel.branches)
    : [];

  return (
    <main id="main" className="hs">
      <header className="hs-head">
        <h1>
          {fmt(r.hotspots.length)} of {fmt(files)} files are risky to change
        </h1>
        <p className="meta">
          They change often <b>and</b> have a branch-heavy method: the top 10% of their language on both, with at least
          three commits in the last 12 months. Either one alone is common; together they make a change easy to get
          wrong. The analysis calls these files <i>hotspots</i>.
        </p>
      </header>

      {r.hotspots.length === 0 ? (
        <div className="hs-plot hs-none" role="status">
          <p>
            No file in this run meets the rule. Robustness runs check determinism, runtime and coverage, and some repos
            have too little recent history for it.
          </p>
        </div>
      ) : (
        <div className="hs-body">
          <section className="hs-plot" aria-labelledby="plot-h">
            <div className="hs-tools">
              <h2 id="plot-h">How often a file changes, against how complex it is</h2>
              <label className="select">
                Group
                <select value={group} onChange={(e) => changeGroup(e.target.value)}>
                  <option value="all">All groups ({langCount})</option>
                  {group !== "all" && !groups.some(([id]) => id === group) && (
                    <option value={group}>{groupLabel ?? group} (0)</option>
                  )}
                  {groups.map(([id, n]) => (
                    <option key={id} value={id}>
                      {G[id] ? gname(G[id]) : id} ({n})
                    </option>
                  ))}
                </select>
              </label>
              {langs.length > 1 && (
                <div className="seg" role="group" aria-label="Language">
                  {langs.map((l) => (
                    <button key={l} aria-pressed={lang === l} onClick={() => changeLang(l)}>
                      {langName(l)} <span className="mono">{r.scatter[l].cut.count}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {inLang.length === 0 ? (
              <div className="hs-empty" role="status">
                <p>
                  No {langName(lang)} files in {groupLabel ?? "this group"} are risky to change.
                </p>
                <button className="btn" onClick={() => changeGroup("all")}>
                  Show all groups
                </button>
              </div>
            ) : (
              !narrow &&
              r.scatter[lang] && (
                <Scatter
                  lang={lang}
                  data={r.scatter[lang]}
                  hotspots={inLang}
                  selected={sel?.id ?? null}
                  rankOf={rankOf}
                  scope={groupLabel}
                  onPick={pick}
                  onOpen={open}
                />
              )
            )}

            {inLang.length > 0 && (
              <details
                className="hs-list"
                open={narrow || listOpen}
                onToggle={(e) => setListOpen(e.currentTarget.open)}
              >
                <summary>
                  {narrow ? "" : "As a list: "}
                  {listed.length} {langName(lang)} files{groupLabel ? ` in ${groupLabel}` : ""}, in finding order
                </summary>
                <ol>
                  {listed.map((h) => (
                    <li key={h.id}>
                      <button
                        className={sel?.id === h.id ? "on" : ""}
                        aria-pressed={sel?.id === h.id}
                        onClick={() => pick(h)}
                      >
                        <span className={`n mono ${h.rank != null ? "is-top" : ""}`}>{rankOf.get(h.id)}</span>
                        <span className="mono nm">{h.name}</span>
                        <span className="meta">
                          {h.commits} commits · {h.branches} branches
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            )}

            <p className="meta hs-more">
              Every one of these files has a finding page, listed with the other findings in{" "}
              <a href={`#/${r.id}`}>the Overview's Findings list</a>.
            </p>
          </section>

          <aside className="hs-side" aria-live="polite" aria-label="Selected file" ref={side}>
            {sel ? (
              <div className="sel">
                <div className="drawer-h">
                  <h2 className="lbl">{selRank != null ? `Finding ${selRank}` : "Selected file"}</h2>
                  <button className="icon-btn" onClick={() => setSel(null)} aria-label="Clear selection (Esc)">
                    <X size={16} />
                  </button>
                </div>
                <h3 className="mono hs-name">{sel.name}</h3>
                <p className="meta mono path">{sel.path}</p>
                <p className="meta hs-window">Last 12 months</p>
                <dl className="kv">
                  <dt>Commits</dt>
                  <dd>{fmt(sel.commits)}</dd>
                  <dt>Lines changed</dt>
                  <dd>{fmt(sel.churn)}</dd>
                  <dt>Busiest method</dt>
                  <dd>{fmt(sel.branches)} branches</dd>
                  {sel.group && G[sel.group] && (
                    <>
                      <dt>Group</dt>
                      <dd>{gname(G[sel.group])}</dd>
                    </>
                  )}
                </dl>
                <h3 className="lbl hs-why">Why it ranks here, among {langName(sel.lang)} files</h3>
                <dl className="kv">
                  <dt>Changes</dt>
                  <dd>{topText(sel.act)}</dd>
                  <dt>Complexity</dt>
                  <dd>{topText(sel.exp)}</dd>
                  <dt>Score</dt>
                  <dd>{(sel.score * 100).toFixed(1)} / 100</dd>
                </dl>
                <p className="meta hs-score-note">
                  The score is the average of the two percentiles. Findings are ordered by it, rule breaches first
                  {selRank != null ? `, which puts this file at number ${selRank}` : ""}.
                </p>
                <div className="drawer-actions">
                  {selRank != null && (
                    <a className="btn primary" href={`#/${r.id}/finding/${selRank}`}>
                      Open finding {selRank} <ArrowRight size={14} aria-hidden="true" />
                    </a>
                  )}
                  {sel.path && (
                    <a className="btn" href={`${r.url}/blob/${r.sha}/${sel.path}`} target="_blank" rel="noopener">
                      View file <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  )}
                </div>
                {sameDot.length > 0 && (
                  <div className="hs-same">
                    <h3 className="lbl hs-why">
                      Same dot: {sameDot.length} more {sameDot.length === 1 ? "file" : "files"}
                    </h3>
                    <ul>
                      {sameDot.map((h) => (
                        <li key={h.id}>
                          <button className="link mono" onClick={() => pick(h)}>
                            {h.name}
                          </button>
                          <span className="meta"> · finding {rankOf.get(h.id)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="meta note">
                  {selTop?.judgement
                    ? `In the Top 5, with an LLM judgement${selTop.judgement.effort ? ` (${selTop.judgement.effort} effort)` : ""} on its page.`
                    : "Outside the Top 5: its page has the measured facts and location; LLM judgements are for the Top 5 only."}
                </p>
              </div>
            ) : (
              <div className="sel">
                <h2 className="lbl">How to read it</h2>
                <ul className="howto">
                  <li>Each dot is a file that is risky to change; numbered dots are in the Top 5.</li>
                  <li>Further right means it changes more often; higher means its busiest method branches more.</li>
                  <li>Click a dot, or use Tab and the arrow keys, to see its numbers. Enter opens its finding.</li>
                </ul>
              </div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
