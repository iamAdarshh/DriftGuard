import { ReactFlowProvider } from "@xyflow/react";
import { ArrowLeft, ArrowRight, ExternalLink, FileCode2, GitCommitHorizontal, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { CopyLinkButton } from "../components/bits";
import { FixRail } from "../components/FixList";
import { SheetMap } from "../components/SheetMap";
import {
  DIM,
  LABEL,
  TACTIC,
  TYPE,
  factLine,
  factName,
  fixTitle,
  fmt,
  gname,
  groupMap,
  topText,
  repoName,
  short,
} from "../lib/format";
import { highlight } from "../lib/highlight";
import { go } from "../lib/route";
import type { Repo } from "../lib/types";

/** The judge cites measured facts by their field names (method_branches = 59). Set them as code so they read
    as references to the facts table, not as typos; the plain wording belongs in the judge prompt. */
function withFactNames(text: string) {
  return text.split(/\b([a-z]+(?:_[a-z]+)+)\b/).map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p));
}

export function Finding({ r, arg }: { r: Repo; arg: string | undefined }) {
  if (r.top.length === 0)
    return (
      <main id="main" className="state">
        <h1>No ranked findings for {repoName(r)}</h1>
        <p className="meta">This run has no Top 5. Robustness runs check determinism, runtime and coverage only.</p>
        <a className="btn" href={`#/${r.id}`}>
          Back to the overview
        </a>
      </main>
    );
  return <FindingView r={r} arg={arg} />;
}

function FindingView({ r, arg }: { r: Repo; arg: string | undefined }) {
  const all = [...r.top, ...r.rest];
  const rank = Math.min(all.length, Math.max(1, Number(arg) || 1));
  const t = all[rank - 1];
  /** Only the Top 5 carry code excerpts, commits and a judgement; the rest show facts and locations. */
  const light = rank > r.top.length;
  const G = groupMap(r);
  const [tab, setTab] = useState(0);
  /** A line range the judge cited, highlighted in the code after a click on its chip. */
  const [cited, setCited] = useState<{ start: number; end: number } | null>(null);
  const [prevKey, setPrevKey] = useState(`${r.id}-${rank}`);
  if (prevKey !== `${r.id}-${rank}`) {
    setPrevKey(`${r.id}-${rank}`);
    setTab(0);
    setCited(null);
  }

  const ev = t.evidence[tab] ?? t.evidence[0];
  const baseline = t.facts.some((f) => f.name === "in_maintainer_baseline" && f.value);
  const facts = t.facts.filter((f) => f.name !== "in_maintainer_baseline");
  const tabName = (i: number) =>
    t.type === "project_rule" ? (i === 0 ? "The documented rule" : "The breaking import") : `Witness ${i + 1}`;
  const hl = (i: number) =>
    cited
      ? ev.start + i >= cited.start && ev.start + i <= cited.end
      : t.type === "hotspot" || t.type === "dependency_cycle"
        ? false
        : i >= 3 && i <= ev.lines.length - 4;
  const j = t.judgement;
  /** The first step: the judge's wording when it ran, otherwise the analyzer's own first-inspection hint. */
  const step = j?.firstInspection ?? t.firstInspection;
  const prev = rank > 1 ? all[rank - 2] : null;
  const next = rank < all.length ? all[rank] : null;

  // ← / → open the previous / next finding. Arrow keys are not character keys (WCAG 2.1.4), and they stay
  // with whatever already uses them: text fields, the evidence tabs, a scrollable code block.
  const prevHref = prev ? `#/${r.id}/finding/${prev.rank}` : null;
  const nextHref = next ? `#/${r.id}/finding/${next.rank}` : null;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLElement &&
        el.closest('input, textarea, select, pre, [role="tab"], [contenteditable], dialog')
      )
        return;
      const href = e.key === "ArrowLeft" ? prevHref : nextHref;
      if (!href) return;
      e.preventDefault();
      go(href);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [prevHref, nextHref]);
  const showSpan = (s: { file: string; start: number; end: number }) => {
    const i = t.evidence.findIndex((e) => e.file === s.file && e.start <= s.end && e.end >= s.start);
    if (i >= 0) setTab(i);
    setCited({ start: s.start, end: s.end });
    document.getElementById("ev-h")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <main id="main" className="fd">
      <FixRail r={r} current={rank} />

      <article className="fd-main" key={`${r.id}-${rank}`}>
        <header className="fd-head">
          <div className="fd-title">
            <span
              className={`badge big ${t.type === "project_rule" ? "rule" : ""} ${light ? "more" : ""}`}
              style={{ viewTransitionName: `fix-${rank}` }}
            >
              {rank}
            </span>
            <div>
              <h1>{fixTitle(t)}</h1>
              {/* A rule breach's title says which import crosses which boundary, so it stays in full. */}
              <p className="fd-sub">{t.type === "project_rule" ? t.title : `${TYPE[t.type]} · ${factLine(t)}`}</p>
              <div className="fd-tags">
                <span className="chip">{LABEL[t.label] ?? t.label}</span>
                <span className="chip">{DIM[t.dimension]}</span>
                {t.groups.slice(0, 3).map(
                  (gid) =>
                    G[gid] && (
                      <span className="chip" key={gid}>
                        <span className="unit xs" style={{ background: G[gid].tint }}>
                          {G[gid].code}
                        </span>
                        {gname(G[gid])}
                      </span>
                    ),
                )}
                {t.groups.length > 3 && <span className="chip">+{t.groups.length - 3} groups</span>}
              </div>
            </div>
          </div>
          <CopyLinkButton />
        </header>

        {(j || step) && (
          <section className="fd-do" aria-labelledby="do-h">
            <h2 id="do-h" className="lbl">
              What to do
            </h2>
            {j && <p className="fd-task">{j.task.replace(/[.\s]+$/, "")}.</p>}
            {step && (
              <p className="fd-step">
                <span className="lbl">First step</span>
                <span>{step.split(/(\S+:\d+)/).map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}</span>
              </p>
            )}
            <p className="fd-do-foot">
              {j?.effort && (
                <span className={`effort-tag ${j.effort}`} title={j.effortReason ?? undefined}>
                  <span className="effort-bars" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  {j.effort[0].toUpperCase() + j.effort.slice(1)} effort
                </span>
              )}
              {j && (
                <span className="llm-tag" title={`LLM judgement by ${j.model}`}>
                  <Sparkles size={12} aria-hidden="true" />
                  LLM judgement
                </span>
              )}
            </p>
          </section>
        )}

        <div className="fd-grid">
          <div>
            <section className="sect first-sect" aria-labelledby="facts-h">
              <h2 id="facts-h">Measured facts</h2>
              {facts.some((f) => f.percentile != null && f.percentile >= 0.5) && (
                <p className="meta facts-cap">Percentiles rank each value against its peers in {repoName(r)}.</p>
              )}
              <table className="facts">
                <tbody>
                  {facts.map((f) => (
                    <tr key={f.name}>
                      <th scope="row">
                        {factName(f.name)}
                        {f.percentile != null && f.percentile >= 0.5 && (
                          <span className="pct">
                            <span className="bar" aria-hidden="true">
                              <i style={{ width: `${f.percentile * 100}%` }} />
                            </span>
                            <span title={`${(f.percentile * 100).toFixed(1)}th percentile`}>
                              {topText(f.percentile)}
                            </span>
                          </span>
                        )}
                      </th>
                      <td className="val">
                        {fmt(f.value)}
                        {/* The label usually names the unit already ("Commits touching the file"). */}
                        {!factName(f.name).toLowerCase().includes(f.unit.toLowerCase()) && <small>{f.unit}</small>}
                      </td>
                    </tr>
                  ))}
                  {baseline && (
                    <tr>
                      <th scope="row">Maintainers already list this file in their baseline</th>
                      <td className="val small">yes</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </section>

            <section className="sect" aria-labelledby="ev-h">
              <h2 id="ev-h">
                <FileCode2 size={17} aria-hidden="true" />
                Evidence at commit <span className="mono">{short(r.sha)}</span>
              </h2>
              {t.evidence.length > 1 && (
                <div className="tabs" role="tablist" aria-label="Evidence">
                  {t.evidence.map((_, i) => (
                    <button
                      role="tab"
                      key={i}
                      aria-selected={tab === i}
                      onClick={() => {
                        setTab(i);
                        setCited(null);
                      }}
                    >
                      {tabName(i)}
                    </button>
                  ))}
                  {t.evidenceCount > t.evidence.length && (
                    <span className="meta tabs-more">{t.evidenceCount - t.evidence.length} more witnesses</span>
                  )}
                </div>
              )}
              <div className="code">
                <div className="code-h">
                  <span className="path" title={ev.file}>
                    {ev.file}
                  </span>
                  <span className="mono nowrap">
                    lines {ev.start}–{ev.end}
                  </span>
                  <a
                    className="btn xs"
                    href={`${r.url}/blob/${r.sha}/${ev.file}#L${ev.start}-L${ev.end}`}
                    target="_blank"
                    rel="noopener"
                  >
                    GitHub <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
                {ev.lines.length === 0 ? (
                  <p className="meta code-none">
                    Code excerpts are shown for the top 5 only. Open these lines on GitHub to read them.
                  </p>
                ) : (
                  <pre tabIndex={0} aria-label={`Code from ${ev.file}, lines ${ev.start} to ${ev.end}`}>
                    {ev.lines.map((l, i) => (
                      <div className={`ln ${hl(i) ? "hl" : ""}`} key={i}>
                        <span>{ev.start + i}</span>
                        <span dangerouslySetInnerHTML={{ __html: highlight(l) || " " }} />
                      </div>
                    ))}
                  </pre>
                )}
              </div>
              {t.type === "hotspot" && !light && (
                <p className="meta note">
                  The busiest method starts at line {ev.start}. The commits below touched the file; they don't prove
                  this method changed.
                </p>
              )}
            </section>

            {t.commits.length > 0 && (
              <section className="sect" aria-labelledby="c-h">
                <h2 id="c-h">
                  <GitCommitHorizontal size={17} aria-hidden="true" />
                  Recent commits on this file
                </h2>
                <ul className="commits">
                  {t.commits.map((c) => (
                    <li key={c.sha}>
                      <a className="mono" href={`${r.url}/commit/${c.sha}`} target="_blank" rel="noopener">
                        {short(c.sha)}
                      </a>
                      <span>{c.subject}</span>
                      <span className="meta mono nowrap date">{c.date}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <div>
            <section className="sect first-sect" aria-labelledby="int-h">
              <h2 id="int-h">
                Why it matters
                {j && (
                  <span className="llm-tag" title={`LLM judgement by ${j.model}`}>
                    <Sparkles size={12} aria-hidden="true" />
                    LLM judgement
                  </span>
                )}
              </h2>
              {j ? (
                <div className="judge">
                  <p>{withFactNames(j.interpretation)}</p>
                  {j.spans.length > 0 && (
                    <p className="judge-cites">
                      <span className="meta">Cites</span>
                      {j.spans.map((s) => (
                        <button
                          key={`${s.file}:${s.start}`}
                          className="chip cite"
                          onClick={() => showSpan(s)}
                          title={`Show ${s.file}, lines ${s.start} to ${s.end}`}
                        >
                          {s.file.split("/").pop()}:{s.start}–{s.end}
                        </button>
                      ))}
                    </p>
                  )}
                  <h3>Effort of the first fix</h3>
                  {j.effort ? <p>{j.effortReason}</p> : <p className="meta">Not estimated in this judgement.</p>}
                  <h3>What is uncertain</h3>
                  <p className="meta">{withFactNames(j.uncertainty)}</p>
                  <p className="judge-by">
                    Written by <span className="mono">{j.model}</span> from the facts and evidence on this page.
                  </p>
                </div>
              ) : (
                <p className="meta">
                  {light
                    ? "LLM judgements are written for the top 5 only. The facts and evidence stand on their own."
                    : "No LLM judgement for this finding yet. The facts and evidence stand on their own."}
                </p>
              )}
            </section>
            <section className="sect" aria-labelledby="rem-h">
              <h2 id="rem-h">Allowed remedies</h2>
              <p className="meta">
                From the modifiability-tactics catalogue, chosen by finding type and the conditions in the plan.
              </p>
              {t.tactics.length > 0 ? (
                <div className="fd-tags">
                  {t.tactics.map((x) => (
                    <span className={`chip ${j?.tactic === x ? "picked" : ""}`} key={x}>
                      {TACTIC[x] ?? x}
                      {j?.tactic === x && (
                        <span className="chip-note">
                          <Sparkles size={12} aria-hidden="true" />
                          suggested by the LLM judge
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              ) : (
                // PLAN 4.3: "inspect first" is the intended outcome, not a missing remedy.
                <p className="rem-none">
                  <b>No catalogue tactic applies: inspect first.</b>{" "}
                  {t.type === "hotspot" &&
                    "Hotspots get “Increase cohesion” only when the busy method sits in an oversized component."}
                </p>
              )}
              {j && t.tactics.length > 0 && !t.tactics.includes(j.tactic) && (
                <p className="meta rem-judge">
                  <Sparkles size={12} aria-hidden="true" />
                  {j.tactic === "insufficient_evidence"
                    ? "The LLM judge saw too little evidence to suggest one of these."
                    : "The LLM judge found none of these supported by the cited lines."}
                </p>
              )}
            </section>
            <section className="sect" aria-labelledby="where-h">
              <h2 id="where-h">Where it sits</h2>
              <div className="mini">
                <ReactFlowProvider>
                  <SheetMap repo={r} ego={t.groups} threshold={1} hideHub={false} compact />
                </ReactFlowProvider>
              </div>
              <p className="meta note">
                <a href={`#/${r.id}`}>Open on the full map</a>
              </p>
            </section>
          </div>
        </div>

        <p className="meta fd-keys">
          <kbd>←</kbd> <kbd>→</kbd> previous / next finding
        </p>
        <nav className="fd-pager" aria-label="Other findings">
          {prev ? (
            <a href={`#/${r.id}/finding/${prev.rank}`} aria-keyshortcuts="ArrowLeft">
              <ArrowLeft size={14} aria-hidden="true" />
              <span>
                <span className="meta">Finding {prev.rank}</span>
                <b>{fixTitle(prev)}</b>
              </span>
            </a>
          ) : (
            <span />
          )}
          {next && (
            <a href={`#/${r.id}/finding/${next.rank}`} className="next" aria-keyshortcuts="ArrowRight">
              <span>
                <span className="meta">Finding {next.rank}</span>
                <b>{fixTitle(next)}</b>
              </span>
              <ArrowRight size={14} aria-hidden="true" />
            </a>
          )}
        </nav>
      </article>
    </main>
  );
}
