import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  TYPE,
  driftHeadline,
  factLine,
  fixTitle,
  fmt,
  gname,
  groupMap,
  langName,
  since,
  totalLines,
} from "../lib/format";
import { go, repoHref } from "../lib/route";
import type { Repo, TopFinding } from "../lib/types";
import { Unit, VerdictPair } from "./bits";

interface ListProps {
  r: Repo;
  current?: number;
  onHover?: (t: TopFinding | null) => void;
}
interface ItemsProps extends ListProps {
  items: TopFinding[];
  more?: boolean;
  id?: string;
}

/** Rows per page. Page 1 is exactly the Top 5; later pages hold the rest in the same score order. */
const PAGE = 5;

/** One list of findings. The Top 5 is numbered on a filled badge; `more` rows (6+) use a quieter outlined one. */
export function FixList({ r, current, onHover, items, more, id }: ItemsProps) {
  const G = groupMap(r);
  const open = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
    e.preventDefault();
    go(href);
  };
  return (
    <ol className={`fixes ${more ? "more" : ""}`} start={items[0]?.rank} id={id}>
      {items.map((t) => {
        const g = t.groups[0] ? G[t.groups[0]] : undefined;
        const href = repoHref(r, `/finding/${t.rank}`);
        return (
          <li key={t.rank}>
            <a
              href={href}
              className={`fix ${t.type === "project_rule" ? "rule" : ""}`}
              aria-current={current === t.rank ? "page" : undefined}
              onMouseEnter={() => onHover?.(t)}
              onMouseLeave={() => onHover?.(null)}
              onFocus={() => onHover?.(t)}
              onBlur={() => onHover?.(null)}
              onClick={(e) => open(e, href)}
            >
              <span
                className="n"
                // Overview's numbers morph into the finding page's badge; a finding page already owns `fix-N`.
                style={current == null && !more ? { viewTransitionName: `fix-${t.rank}` } : undefined}
              >
                <span className="sr-only">Finding </span>
                {t.rank}
              </span>
              <span>
                <span className="t">{fixTitle(t)}</span>
                <span className="f">
                  {g && <Unit g={g} small />}
                  {g && <span className="sr-only">In {gname(g)}. </span>}
                  <span className="fl" title={`${TYPE[t.type]} · ${factLine(t)}`}>
                    {TYPE[t.type]} · {factLine(t)}
                  </span>
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** The Findings sidebar. Overview and every finding page render the same one; only the highlight moves.
    Paged five at a time, so it never scrolls; the footer (pager and repo facts) stays put. */
export function FixRail({ r, current, onHover }: ListProps) {
  // On Overview the list is the page's main content; on a finding page the finding title is the h1.
  const H = current == null ? "h1" : "h2";
  const pages = (r.top.length ? 1 : 0) + Math.ceil(r.rest.length / PAGE);
  const pageOf = (rank: number) => (rank <= r.top.length ? 0 : 1 + Math.floor((rank - r.top.length - 1) / PAGE));
  const [page, setPage] = useState(current ? pageOf(current) : 0);
  // Opening a finding (or another repo) turns to the page that holds it; the pager moves freely in between.
  const [prevKey, setPrevKey] = useState(`${r.id}-${current ?? ""}`);
  if (prevKey !== `${r.id}-${current ?? ""}`) {
    setPrevKey(`${r.id}-${current ?? ""}`);
    setPage(current ? pageOf(current) : 0);
  }
  const items = page === 0 ? r.top : r.rest.slice((page - 1) * PAGE, page * PAGE);
  const first = items[0]?.rank ?? 0;
  const last = items[items.length - 1]?.rank ?? 0;

  const list = useRef<HTMLDivElement>(null);
  /** After ↑/↓ crosses a page edge, which row of the new page takes focus. */
  const pending = useRef<"first" | "last" | null>(null);
  useEffect(() => {
    if (!pending.current) return;
    const links = list.current?.querySelectorAll<HTMLAnchorElement>("a.fix");
    (pending.current === "first" ? links?.[0] : links?.[links.length - 1])?.focus();
    pending.current = null;
  }, [page]);

  /** Arrow keys (and j / k) move between findings while the list has focus, turning the page at its edges;
      Enter opens one. Scoped to the list, so single-key shortcuts never fire elsewhere (WCAG 2.1.4). */
  const moveFocus = (e: KeyboardEvent<HTMLElement>) => {
    const step = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
    if (!step) return;
    const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a.fix")];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const to = (at < 0 ? 0 : at) + step;
    e.preventDefault();
    if (to >= links.length && page < pages - 1) {
      pending.current = "first";
      setPage(page + 1);
    } else if (to < 0 && page > 0) {
      pending.current = "last";
      setPage(page - 1);
    } else links[Math.min(links.length - 1, Math.max(0, to))]?.focus();
  };

  return (
    <section className="rail" aria-labelledby="fix-h">
      <H id="fix-h" className="rail-h">
        Findings
      </H>
      {!r.top.length && <p className="meta rail-sub">No ranked findings in this run.</p>}
      <div ref={list} onKeyDown={moveFocus}>
        <FixList r={r} current={current} onHover={onHover} items={items} more={page > 0} id="fix-list" />
      </div>

      <footer className="rail-foot">
        {pages > 1 && (
          <nav className="pager" aria-label="Findings pages">
            <button
              type="button"
              className="btn xs"
              onClick={() => setPage(page - 1)}
              disabled={page === 0}
              aria-label="Previous five findings"
              aria-controls="fix-list"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="mono pager-at" aria-live="polite">
              {first}–{last} <span className="meta">of {fmt(r.findingTotal)}</span>
            </span>
            <button
              type="button"
              className="btn xs"
              onClick={() => setPage(page + 1)}
              disabled={page >= pages - 1}
              aria-label="Next five findings"
              aria-controls="fix-list"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
            {page > 0 && (
              <button type="button" className="btn xs pager-top" onClick={() => setPage(0)}>
                Top 5
              </button>
            )}
          </nav>
        )}
        {r.top.length > 0 && (
          <p className="meta rail-keys">
            <kbd>↑</kbd> <kbd>↓</kbd> move through the list, <kbd>Enter</kbd> opens a finding.
            {current == null && " Hover or focus one to see where it sits on the map."}
          </p>
        )}
        <dl className="rail-facts">
          <div>
            <dt>Analysed</dt>
            <dd>
              <span className="mono">{fmt(totalLines(r))}</span> lines ·{" "}
              {r.languages.map((l) => langName(l.language)).join(" + ")}
            </dd>
          </div>
          <div>
            <dt>Since {since(r) ?? "the baseline"}</dt>
            <dd>
              {r.drift ? (
                <a
                  className="rail-drift"
                  href={repoHref(r, "/drift")}
                  aria-label={`${driftHeadline(r)} Open the drift view.`}
                >
                  <VerdictPair r={r} />
                </a>
              ) : (
                <span className="meta">no earlier snapshot</span>
              )}
            </dd>
          </div>
        </dl>
      </footer>
    </section>
  );
}
