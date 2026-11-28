import {
  Check,
  ExternalLink,
  History,
  Link2,
  List,
  Map as MapIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { EdgeTable } from "../components/EdgeTable";
import { FindingList } from "../components/FindingList";
import { ModuleMap } from "../components/ModuleMap";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { Button } from "../components/ui/button";
import { useAnalysis, useIndex } from "../lib/data";
import { exploreUrl } from "../lib/graph";
import { defaultThreshold } from "../lib/map";
import {
  displayName,
  languageLabel,
  languageName,
  summariseRepos,
  totalLines,
} from "../lib/repos";
import { cn, formatLines, formatPercent } from "../lib/utils";
import type { Analysis, Edge, Node } from "../types/analysis";

/* DESIGN.md §2.2: verdict strip → Fix first (Top 5) → module map. Shows only what
   the analysis contains: no findings yet means an explained empty state, not samples. */

function Cell({
  label,
  children,
  note,
  small = false,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
  small?: boolean;
}) {
  return (
    <div className="grid content-start gap-1 p-4">
      <span className="text-xs text-text-2">{label}</span>
      <span
        className={small ? "text-base font-semibold" : "text-lg font-semibold"}
      >
        {children}
      </span>
      {note && <span className="text-xs text-text-2">{note}</span>}
    </div>
  );
}

function FactStrip({ analysis }: { analysis: Analysis }) {
  const m = analysis.meta;
  const unresolved = m.coverage.reduce(
    (s, c) => s + c.coverage.unresolved + c.coverage.ambiguous,
    0,
  );
  const resolved = m.coverage.reduce((s, c) => s + c.coverage.resolved, 0);
  return (
    <section
      aria-label="Key facts"
      className="grid grid-cols-4 divide-x divide-border rounded-card border border-border bg-surface max-lg:grid-cols-2 max-lg:divide-x-0 max-sm:grid-cols-1"
    >
      <Cell
        label="Findings"
        note={
          analysis.findings.length === 0
            ? "detectors have not run on this snapshot"
            : "ranked below"
        }
      >
        {analysis.findings.length}
      </Cell>
      <Cell
        small
        label="Resolver coverage"
        note={`${unresolved.toLocaleString("en-US")} unresolved of ${(resolved + unresolved).toLocaleString("en-US")}`}
      >
        {m.coverage
          .map(
            (c) =>
              `${languageName(c.language)} ${formatPercent(c.coverage.ratio)}`,
          )
          .join(" · ")}
      </Cell>
      <Cell
        label="Change history"
        note={`since ${m.history.since} · ${m.history.excluded_bulk} bulk and ${m.history.excluded_bot} bot commits left out`}
      >
        {m.history.commits.toLocaleString("en-US")} commits
      </Cell>
      <Cell
        label="Snapshot"
        note={`${m.committed_at.slice(0, 10)}${m.timings ? ` · analysed in ${m.timings.total.toFixed(1)} s` : ""}`}
      >
        <span className="font-mono">{m.sha.slice(0, 7)}</span>
      </Cell>
    </section>
  );
}

function SelectionSummary({
  repo,
  group,
  edges,
  byId,
}: {
  repo: string;
  group: Node | null;
  edges: Edge[];
  byId: Map<string, Node>;
}) {
  if (!group)
    return (
      <p className="text-text-2">
        <span className="font-semibold text-text">Select a group</span> to see
        what it uses and what uses it.
      </p>
    );
  const name = (id: string) => byId.get(id)?.name ?? id;
  const out = edges
    .filter((e) => e.src === group.id)
    .sort((a, b) => b.source_files - a.source_files);
  const inc = edges
    .filter((e) => e.dst === group.id)
    .sort((a, b) => b.source_files - a.source_files);
  const list = (items: Edge[], key: "src" | "dst") =>
    items.length === 0
      ? "nothing"
      : items
          .slice(0, 5)
          .map((e) => `${name(e[key])} (${e.source_files})`)
          .join(", ") +
        (items.length > 5 ? `, and ${items.length - 5} more` : "");
  const m = group.metrics;
  return (
    <div className="grid gap-1">
      <p>
        <span className="font-semibold">{group.name}</span>{" "}
        <Link to={exploreUrl(repo, group.id)} className="text-sm">
          Open its modules
        </Link>{" "}
        <span className="font-mono text-xs text-text-2">
          {m.lines.toLocaleString("en-US")} lines · {m.classes} classes ·{" "}
          {m.commits} commits · {m.authors} authors · max {m.max_branches}{" "}
          branches in one method
        </span>
      </p>
      <p className="text-xs text-text-2">
        Uses {out.length}: {list(out, "dst")} (source files)
      </p>
      <p className="text-xs text-text-2">
        Used by {inc.length}: {list(inc, "src")}
      </p>
    </div>
  );
}

function Overview({
  analysis,
  hasPreAi,
}: {
  analysis: Analysis;
  hasPreAi: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "list" ? "list" : "map";
  const selected = params.get("group");
  const [copied, setCopied] = useState(false);

  const groups = useMemo(
    () => analysis.nodes.filter((n) => n.level === "group"),
    [analysis],
  );
  const edges = useMemo(
    () => analysis.edges.filter((e) => e.level === "group"),
    [analysis],
  );
  const byId = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const threshold = useMemo(
    () => defaultThreshold(edges.map((e) => e.source_files)),
    [edges],
  );
  const shownCount = edges.filter((e) => e.source_files >= threshold).length;
  const selectedGroup = selected ? (byId.get(selected) ?? null) : null;

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  const m = analysis.meta;
  const snapshot = m.snapshot;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-1">
          <h1 className="text-xl font-bold tracking-tight">
            {displayName(m.repo)}
          </h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-text-2">
            <span>{languageLabel(m)}</span>
            <span aria-hidden="true">·</span>
            <span>{formatLines(totalLines(m))} lines analysed</span>
            <span aria-hidden="true">·</span>
            <a href={m.url} className="inline-flex items-center gap-1">
              {m.url.replace("https://", "")}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0">
          {hasPreAi && (
            <nav
              aria-label="Snapshot"
              className="inline-flex rounded-control border border-border bg-bg p-0.5"
            >
              {(["head", "pre_ai"] as const).map((s) => (
                <Link
                  key={s}
                  to={{ search: s === "head" ? "" : "?snapshot=pre_ai" }}
                  aria-current={snapshot === s ? "page" : undefined}
                  className={cn(
                    "rounded px-3 py-1 text-sm font-medium whitespace-nowrap no-underline transition-colors duration-(--duration-fast)",
                    snapshot === s
                      ? "bg-surface text-text shadow-1"
                      : "text-text-2 hover:text-text",
                  )}
                >
                  {s === "head" ? "Now" : "Before March 2025"}
                </Link>
              ))}
            </nav>
          )}
          {hasPreAi && (
            <Button asChild>
              <Link to={`/${encodeURIComponent(m.repo)}/drift`}>
                <History aria-hidden="true" />
                Changes since March 2025
              </Link>
            </Button>
          )}
          <Button
            onClick={() => {
              void navigator.clipboard?.writeText(window.location.href);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            }}
          >
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <Link2 aria-hidden="true" />
            )}
            {copied ? "Link copied" : "Copy link"}
          </Button>
          <span role="status" className="sr-only">
            {copied ? "Link copied" : ""}
          </span>
        </div>
      </div>

      <FactStrip analysis={analysis} />

      <div
        className={cn(
          "grid items-start gap-6",
          analysis.ranking.length > 0 &&
            "grid-cols-[minmax(320px,400px)_minmax(0,1fr)] max-xl:grid-cols-1",
        )}
      >
        <section
          aria-labelledby="fix-first"
          className="rounded-card border border-border bg-surface"
        >
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <h2 id="fix-first" className="text-base font-semibold">
              Fix first
            </h2>
            <span className="text-text-2">
              {analysis.ranking.length > 0
                ? `Top ${analysis.ranking.length} of ${analysis.findings.length}`
                : "none yet"}
            </span>
          </div>
          <FindingList analysis={analysis} />
        </section>

        <section
          aria-labelledby="map-title"
          className="min-w-0 rounded-card border border-border bg-surface"
        >
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
            <h2 id="map-title" className="text-base font-semibold">
              Module map
            </h2>
            <span className="text-text-2">
              {groups.length} groups · {edges.length} arrows
            </span>
            <div
              role="group"
              aria-label="View"
              className="ml-auto inline-flex rounded-control border border-border bg-bg p-0.5 max-sm:hidden"
            >
              {(
                [
                  ["map", "Map", MapIcon],
                  ["list", "List", List],
                ] as const
              ).map(([v, text, Icon]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => update({ view: v === "map" ? null : v })}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded px-3 py-1 text-sm font-medium transition-colors duration-(--duration-fast)",
                    view === v
                      ? "bg-surface text-text shadow-1"
                      : "text-text-2 hover:text-text",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                  {text}
                </button>
              ))}
            </div>
          </div>

          {/* On phones the map is replaced by its list (DESIGN.md §8). */}
          <div
            className={cn(
              "max-h-[70vh] overflow-auto bg-bg p-2 max-sm:hidden",
              view === "list" && "hidden",
            )}
          >
            <ModuleMap
              groups={groups}
              edges={edges}
              threshold={threshold}
              selected={selected}
              onSelect={(id) => update({ group: id })}
              label={`Module groups of ${displayName(m.repo)} and the dependencies between them`}
            />
          </div>
          <div
            className={cn(
              "max-h-[70vh] overflow-auto",
              view === "map" && "sm:hidden",
            )}
          >
            <EdgeTable
              edges={edges}
              byId={byId}
              selected={selected}
              onClear={() => update({ group: null })}
            />
          </div>

          <div aria-live="polite" className="border-t border-border px-4 py-3">
            <SelectionSummary
              repo={m.repo}
              group={selectedGroup}
              edges={edges}
              byId={byId}
            />
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-4 py-3 text-xs text-text-2">
            <span>
              Arrows point from a group to what it uses; thicker means more
              source files.
            </span>
            {shownCount < edges.length && (
              <span>
                The map shows the {shownCount} arrows with at least {threshold}{" "}
                files; all {edges.length} are in the list.
              </span>
            )}
          </p>
        </section>
      </div>
    </div>
  );
}

export function RepoOverview() {
  const { repo = "" } = useParams();
  const [params] = useSearchParams();
  const wanted = params.get("snapshot") === "pre_ai" ? "pre_ai" : "head";
  const index = useIndex();

  const found =
    index.status === "ready"
      ? summariseRepos(index.data.snapshots).find((r) => r.repo === repo)
      : undefined;
  const snapshot = found
    ? ([found.current, ...found.others].find((s) => s.snapshot === wanted) ??
      found.current)
    : null;
  const analysis = useAnalysis(repo, snapshot?.sha ?? null);

  if (index.status === "loading")
    return <Loading label={`Loading ${displayName(repo)}`} rows={2} />;
  if (index.status === "error")
    return (
      <ErrorState
        title="Could not load this repository"
        error={index.error}
        retry={index.retry}
      />
    );
  if (!found)
    return (
      <EmptyState title={`No results for “${repo}”`}>
        <p>
          It has not been analysed, or the link is wrong.{" "}
          <Link to="/">See the analysed repositories</Link>.
        </p>
      </EmptyState>
    );
  if (analysis.status === "loading")
    return (
      <Loading
        label={`Loading the ${displayName(repo)} analysis (${formatLines(totalLines(snapshot!))} lines)`}
        rows={4}
      />
    );
  if (analysis.status === "error")
    return (
      <ErrorState
        title={`Could not load the ${displayName(repo)} analysis`}
        error={analysis.error}
        retry={analysis.retry}
      />
    );
  return <Overview analysis={analysis.data} hasPreAi={found.hasPreAi} />;
}
