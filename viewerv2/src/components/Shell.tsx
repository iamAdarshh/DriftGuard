import { ChevronRight, FileText, Search, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fixTitle, fmt, gname, repoName, short, since } from "../lib/format";
import { go, repoHref, type Route } from "../lib/route";
import type { Repo } from "../lib/types";

/* The repo bar answers the judges' questions in order: what to fix (Overview), where change risk sits
   (Hotspots), what changed (Drift), and how far to trust it (stable runs, AI calls, Report). */
const VIEWS: [Route["view"], string, string][] = [
  ["overview", "Overview", ""],
  ["hotspots", "Change risk", "/hotspots"],
  ["drift", "Drift", "/drift"],
];
/** Pages that live under a tab: a finding is opened from Overview's Findings list. */
const PARENT: Partial<Record<Route["view"], Route["view"]>> = { finding: "overview" };

export function Top({ r, route, onSearch }: { r: Repo | null; route: Route; onSearch: () => void }) {
  const active = PARENT[route.view] ?? route.view;
  const s = r?.stability;
  const calls = r?.ledger.filter((e) => !e.cached).length ?? 0;
  return (
    <header className="hdr">
      <div className="top">
        <a className="brand" href="#/" aria-label="DriftGuard, all repositories">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <rect x="1" y="2" width="20" height="5" rx="1.5" fill="#8fb8d9" />
            <rect x="1" y="8.5" width="20" height="5" rx="1.5" fill="#e8cf7a" />
            <rect x="1" y="15" width="20" height="5" rx="1.5" fill="#a6cf8a" />
            <path d="M13 1 L9 21" stroke="#e5533f" strokeWidth="2" />
          </svg>
          DriftGuard
        </a>
        {r && (
          <nav className="crumb" aria-label="Breadcrumb">
            <a href="#/">Repositories</a>
            <ChevronRight size={14} aria-hidden="true" />
            <a href={repoHref(r)} aria-current={route.view === "overview" ? "page" : undefined}>
              <b>{repoName(r)}</b>
            </a>
            <span className="mono sha" title={`Pinned commit ${r.sha}`}>
              {short(r.sha)}
            </span>
          </nav>
        )}
        <button className="search" onClick={onSearch} aria-label="Search repositories, findings, groups and modules">
          <Search size={15} aria-hidden="true" />
          <span className="search-t">Jump to a finding, module or file</span>
          <kbd>⌘K</kbd>
        </button>
      </div>
      {r && (
        <div className="rbar">
          <nav className="tabs-nav" aria-label={`${repoName(r)} views`}>
            {VIEWS.map(([v, label, path]) => (
              <a key={v} href={repoHref(r, path)} aria-current={active === v ? "page" : undefined}>
                {label}
                {v === "hotspots" && <span className="count">{fmt(r.hotspots.length)}</span>}
                {v === "drift" && (
                  <span className="count">{r.drift ? `since ${since(r, true) ?? "baseline"}` : "no baseline"}</span>
                )}
              </a>
            ))}
          </nav>
          <div className="trust">
            {s && (
              <span className="trust-i" title="Empty-cache runs, the last with one worker, compared byte for byte">
                {s.identical === s.runs && s.top5 ? (
                  <ShieldCheck size={14} aria-hidden="true" className="ok" />
                ) : (
                  <ShieldAlert size={14} aria-hidden="true" className="bad" />
                )}
                {s.identical}/{s.runs} runs identical
              </span>
            )}
            <a
              className="trust-i"
              href={repoHref(r, "/report", { at: "ledger" })}
              title="Report AI calls, with tokens and cost"
            >
              <Sparkles size={14} aria-hidden="true" />
              {r.ledger.length ? `AI: ${r.ledger.length} calls${calls ? "" : ", all cached"}` : "No AI calls"}
            </a>
            <a
              className="btn sm"
              href={repoHref(r, "/report")}
              aria-current={route.view === "report" ? "page" : undefined}
            >
              <FileText size={14} aria-hidden="true" />
              Report
            </a>
          </div>
        </div>
      )}
    </header>
  );
}

interface Item {
  k: string;
  t: string;
  sub?: string;
  h: string;
}

export function Palette({
  open,
  onClose,
  r,
  repos,
}: {
  open: boolean;
  onClose: () => void;
  r: Repo | null;
  repos: Repo[];
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const items = useMemo(() => {
    const out: Item[] = repos.map((x) => ({ k: "Repository", t: repoName(x), h: repoHref(x) }));
    if (r) {
      for (const [, label, path] of VIEWS) out.push({ k: "View", t: label, h: repoHref(r, path) });
      out.push({ k: "View", t: "Report", h: repoHref(r, "/report") });
      for (const t of [...r.top, ...r.rest])
        out.push({ k: `Finding ${t.rank}`, t: fixTitle(t), h: repoHref(r, `/finding/${t.rank}`) });
      for (const g of r.groups) out.push({ k: "Group", t: gname(g), h: repoHref(r, "", { group: g.id }) });
      for (const g of r.groups)
        for (const m of g.modules)
          out.push({
            k: "Module",
            t: m.name,
            sub: m.id.replace("module:", ""),
            h: repoHref(r, "", { group: g.id }),
          });
      for (const h of r.hotspots.slice(0, 200))
        out.push({
          k: "Hotspot",
          t: h.name,
          sub: h.path ?? undefined,
          h: repoHref(r, "/hotspots", { file: h.id }),
        });
    }
    const s = q.trim().toLowerCase();
    return out.filter((x) => !s || `${x.t} ${x.sub ?? ""}`.toLowerCase().includes(s)).slice(0, 40);
  }, [q, r, repos]);

  const run = (x: Item) => {
    onClose();
    go(x.h);
  };
  const close = () => {
    setQ("");
    setI(0);
    onClose();
  };

  return (
    <dialog
      className="pal"
      ref={ref}
      onClose={close}
      onClick={(e) => e.target === ref.current && close()}
      aria-label="Search"
    >
      <input
        autoFocus
        placeholder="Jump to a repo, view, finding, group, module or hotspot"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setI(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setI((v) => Math.min(items.length - 1, v + 1));
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setI((v) => Math.max(0, v - 1));
          }
          if (e.key === "Enter" && items[i]) run(items[i]);
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls="pal-list"
        aria-activedescendant={items[i] ? `pal-${i}` : undefined}
      />
      <ul id="pal-list" role="listbox" aria-label="Results">
        {items.length ? (
          items.map((x, j) => (
            <li key={j} id={`pal-${j}`} role="option" aria-selected={i === j}>
              <button tabIndex={-1} onClick={() => run(x)} onMouseEnter={() => setI(j)}>
                <span className="k">{x.k}</span>
                <span>
                  {x.t}
                  {x.sub && <span className="meta mono sub"> {x.sub}</span>}
                </span>
              </button>
            </li>
          ))
        ) : (
          <li className="meta empty">Nothing matches “{q}”. Try a module or file name.</li>
        )}
      </ul>
    </dialog>
  );
}
