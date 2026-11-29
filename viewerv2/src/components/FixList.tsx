import type { KeyboardEvent, MouseEvent } from "react";
import { TYPE, factLine, fixTitle, fmt, gname, groupMap, langName, totalLines } from "../lib/format";
import { go, repoHref } from "../lib/route";
import type { Repo, TopFinding } from "../lib/types";
import { Unit, VerdictPair } from "./bits";

interface ListProps {
  r: Repo;
  current?: number;
  onHover?: (t: TopFinding | null) => void;
}

/** Arrow keys (and j / k) move between fixes while the list has focus; Enter opens one.
    Scoped to the list, so single-key shortcuts never fire elsewhere (WCAG 2.1.4). */
function moveFocus(e: KeyboardEvent<HTMLOListElement>) {
  const step = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
  if (!step) return;
  const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>("a.fix")];
  const at = links.indexOf(document.activeElement as HTMLAnchorElement);
  const next = links[Math.min(links.length - 1, Math.max(0, (at < 0 ? 0 : at) + step))];
  if (next) {
    e.preventDefault();
    next.focus();
  }
}

export function FixList({ r, current, onHover }: ListProps) {
  const G = groupMap(r);
  const open = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
    e.preventDefault();
    go(href);
  };
  return (
    <ol className="fixes" onKeyDown={moveFocus}>
      {r.top.map((t) => {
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
                style={current == null ? { viewTransitionName: `fix-${t.rank}` } : undefined}
              >
                <span className="sr-only">Fix </span>
                {t.rank}
              </span>
              <span>
                <span className="t">{fixTitle(t)}</span>
                <span className="f">
                  {g && <Unit g={g} small />}
                  {g && <span className="sr-only">In {gname(g)}. </span>}
                  {TYPE[t.type]} · {factLine(t)}
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ol>
  );
}

/** The Fix first sidebar. Overview and every finding page render the same one; only the highlight moves. */
export function FixRail({ r, current, onHover }: ListProps) {
  // On Overview the list is the page's main content; on a finding page the finding title is the h1.
  const H = current == null ? "h1" : "h2";
  return (
    <section className="rail" aria-labelledby="fix-h">
      <H id="fix-h" className="rail-h">
        Fix first
      </H>
      <p className="meta rail-sub">
        {r.top.length
          ? `${r.top.length} of ${fmt(r.findingTotal)} findings, ranked by change activity and structural exposure.`
          : "No ranked findings in this run."}
      </p>
      <FixList r={r} current={current} onHover={onHover} />
      {r.top.length > 0 && (
        <p className="meta rail-keys">
          <kbd>↑</kbd> <kbd>↓</kbd> move through the list, <kbd>Enter</kbd> opens a fix.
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
          <dt>Since March 2025</dt>
          <dd>
            {r.drift ? (
              <a className="rail-drift" href={repoHref(r, "/drift")} aria-label="Since March 2025: open the drift view">
                <VerdictPair r={r} />
              </a>
            ) : (
              <span className="meta">no earlier snapshot</span>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
