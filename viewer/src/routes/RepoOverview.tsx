import { VerdictBadge } from "../components/VerdictBadge";
import { DIMENSION_NAMES, type SnapshotVerdict } from "../lib/index-types";
import {
  Check,
  ExternalLink,
  FileText,
  History,
  Link2,
  List,
  Map as MapIcon,
  X,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { EdgeTable } from "../components/EdgeTable";
import { FindingList } from "../components/FindingList";
import { ModuleMap } from "../components/ModuleMap";
import { ReportJudgements } from "../components/ReportJudgements";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { Button } from "../components/ui/button";
import { useAnalysis, useIndex } from "../lib/data";
import { exploreUrl } from "../lib/graph";
import { defaultThreshold } from "../lib/map";
import { findingEdgeIds } from "../lib/coupling";
import {
  displayName,
  languageLabel,
  languageName,
  summariseRepos,
  totalLines,
} from "../lib/repos";
import { cn, formatLines, formatPercent } from "../lib/utils";
import type { Analysis, Edge, Node } from "../types/analysis";

/* Facts and ranked findings lead into the judgements and module map. */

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
            ? "no detector found anything to report"
            : `the top ${analysis.ranking.length} are under “Fix first”`
        }
      >
        {analysis.findings.length.toLocaleString("en-US")}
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

function GroupDetails({
  repo,
  group,
  edges,
  byId,
  onClear,
}: {
  repo: string;
  group: Node | null;
  edges: Edge[];
  byId: Map<string, Node>;
  onClear: () => void;
}) {
  const dependencies = useMemo(() => {
    const sorted = edges
      .filter((edge) => edge.src === group?.id || edge.dst === group?.id)
      .sort(
        (a, b) => b.source_files - a.source_files || a.id.localeCompare(b.id),
      );
    return [
      {
        label: "Uses",
        items: sorted.filter((edge) => edge.src === group?.id),
        endpoint: "dst",
      },
      {
        label: "Used by",
        items: sorted.filter((edge) => edge.dst === group?.id),
        endpoint: "src",
      },
    ] as const;
  }, [edges, group]);

  return (
    <aside
      aria-labelledby="group-details-title"
      onKeyDown={(event) => {
        if (event.key === "Escape" && group) onClear();
      }}
      className={cn(
        "order-first min-w-0 bg-surface xl:order-last xl:border-l xl:border-border",
        group
          ? "grid max-h-[45dvh] grid-rows-[auto_minmax(0,1fr)] border-b border-border sm:max-xl:fixed sm:max-xl:inset-x-4 sm:max-xl:bottom-0 sm:max-xl:z-20 sm:max-xl:rounded-t-card sm:max-xl:border sm:max-xl:shadow-2 xl:max-h-[66dvh] xl:border-b-0"
          : "sm:max-xl:hidden",
      )}
    >
      <header
        className={cn(
          "flex items-start justify-between gap-2 bg-surface px-4 py-3 xl:sticky xl:top-14 xl:z-1",
          group && "border-b border-border",
        )}
      >
        <div className="min-w-0">
          <h3
            id="group-details-title"
            key={group?.id}
            className={cn(
              "text-lg font-semibold wrap-anywhere",
              group && "group-details-change",
            )}
          >
            {group?.name ?? "Select a group"}
          </h3>
          {group && (
            <Link
              to={exploreUrl(repo, group.id)}
              className="mt-1 inline-flex min-h-6 items-center text-sm font-medium"
            >
              Open its modules
            </Link>
          )}
        </div>
        {group && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear group selection"
            className="shrink-0"
            onClick={onClear}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </header>
      {group ? (
        <div
          key={group.id}
          role="region"
          aria-label="Group metrics and dependencies"
          tabIndex={0}
          className="min-h-0 space-y-4 overflow-auto overscroll-contain px-4 py-3"
        >
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            {[
              ["Lines", group.metrics.lines],
              ["Classes", group.metrics.classes],
              ["Commits", group.metrics.commits],
              ["Authors", group.metrics.authors],
              ["Max branches in one method", group.metrics.max_branches],
            ].map(([label, value]) => (
              <div
                key={label}
                className={
                  label === "Max branches in one method"
                    ? "col-span-2"
                    : undefined
                }
              >
                <dt className="text-text-2">{label}</dt>
                <dd className="font-mono font-medium">
                  {value.toLocaleString("en-US")}
                </dd>
              </div>
            ))}
          </dl>
          {dependencies.map(({ label, items, endpoint }) => (
            <section key={label} className="border-t border-border pt-3">
              <h4 className="text-sm font-semibold">
                {label} ({items.length})
              </h4>
              {items.length ? (
                <ul className="mt-2 space-y-2 text-sm" role="list">
                  {items.map((edge) => (
                    <li
                      key={edge.id}
                      className="flex flex-wrap items-baseline justify-between gap-x-2 wrap-anywhere"
                    >
                      <span>
                        {byId.get(edge[endpoint])?.name ?? edge[endpoint]}
                      </span>
                      <span className="text-xs text-text-2">
                        {edge.source_files.toLocaleString("en-US")} source{" "}
                        {edge.source_files === 1 ? "file" : "files"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-text-2">No groups</p>
              )}
            </section>
          ))}
        </div>
      ) : (
        <p className="px-4 pb-4 text-sm text-text-2">
          See what it uses and what uses it.
        </p>
      )}
    </aside>
  );
}

function VerdictStrip({
  repo,
  verdicts,
}: {
  repo: string;
  verdicts: SnapshotVerdict[];
}) {
  return (
    <section
      aria-labelledby="verdict-title"
      className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-card border border-border bg-surface px-4 py-3"
    >
      <h2 id="verdict-title" className="text-base font-semibold">
        Since March 2025
      </h2>
      {verdicts.map((v) => (
        <span key={v.dimension} className="inline-flex items-center gap-2">
          <span className="text-text-2">{DIMENSION_NAMES[v.dimension]}</span>
          <VerdictBadge verdict={v.verdict} />
        </span>
      ))}
      <Link
        to={`/${encodeURIComponent(repo)}/drift`}
        className="ml-auto max-sm:ml-0"
      >
        What changed and why
      </Link>
    </section>
  );
}

function Overview({
  analysis,
  hasPreAi,
  verdicts,
}: {
  analysis: Analysis;
  hasPreAi: boolean;
  verdicts: SnapshotVerdict[] | null;
}) {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "list" ? "list" : "map";
  const selected = params.get("group");
  const selectedIssue =
    analysis.findings.find((f) => f.id === params.get("issue")) ?? null;
  const issueEdges = useMemo(
    () => findingEdgeIds(analysis, selectedIssue, "group"),
    [analysis, selectedIssue],
  );
  const [copied, setCopied] = useState(false);
  const mapViewport = useRef<HTMLDivElement>(null);
  const groupPicker = useRef<HTMLSelectElement>(null);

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
  const shownCount = edges.filter(
    (e) => e.source_files >= threshold || issueEdges.has(e.id),
  ).length;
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

  const clearGroup = () => {
    const picker = groupPicker.current;
    const map = mapViewport.current;
    // Keep focus within the visible view when the clear button disappears.
    if (picker?.offsetWidth) picker.focus({ preventScroll: true });
    else
      (map?.querySelector<SVGElement>('[aria-pressed="true"]') ?? map)?.focus({
        preventScroll: true,
      });
    update({ group: null });
  };

  const m = analysis.meta;
  const snapshot = m.snapshot;
  const showVerdictStrip = verdicts && snapshot === "head";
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
          {hasPreAi && !showVerdictStrip && (
            <Button asChild>
              <Link to={`/${encodeURIComponent(m.repo)}/drift`}>
                <History aria-hidden="true" />
                Changes since March 2025
              </Link>
            </Button>
          )}
          <Button asChild>
            <Link
              to={`/${encodeURIComponent(m.repo)}/report${snapshot === "pre_ai" ? "?snapshot=pre_ai" : ""}`}
            >
              <FileText aria-hidden="true" />
              Report
            </Link>
          </Button>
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

      {showVerdictStrip && <VerdictStrip repo={m.repo} verdicts={verdicts} />}

      <FactStrip analysis={analysis} />

      <div className="grid gap-6">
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

        <ReportJudgements key={`${m.repo}:${m.sha}`} analysis={analysis} />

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

          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm">
            <label htmlFor="map-issue">Highlight issue</label>
            <select
              id="map-issue"
              value={selectedIssue?.id ?? ""}
              onChange={(event) =>
                update({ issue: event.target.value || null })
              }
              className="min-h-8 min-w-0 max-w-full rounded-control border border-border-strong bg-surface px-2 text-text"
            >
              <option value="">None</option>
              {analysis.findings.map((finding) => (
                <option key={finding.id} value={finding.id}>
                  {finding.title}
                </option>
              ))}
            </select>
            <span className="text-xs text-text-2">
              Thicker / brighter = more source files. Orange dashed = selected
              issue.
            </span>
            {selectedIssue && (
              <span role="status" className="text-xs text-text-2">
                {issueEdges.size} supporting group arrows.{" "}
                <Link
                  to={`/${encodeURIComponent(m.repo)}/findings/${encodeURIComponent(selectedIssue.id)}`}
                >
                  Open issue details
                </Link>
              </span>
            )}
          </div>
          <div className="grid min-w-0 xl:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]">
            <div className="min-w-0">
              {/* On phones the map is replaced by its list (DESIGN.md §8). */}
              <div className={cn("max-sm:hidden", view === "list" && "hidden")}>
                <ModuleMap
                  groups={groups}
                  edges={edges}
                  issueEdges={issueEdges}
                  threshold={threshold}
                  selected={selectedGroup?.id ?? null}
                  onSelect={(id) => update({ group: id })}
                  label={`Module groups of ${displayName(m.repo)} and the dependencies between them`}
                  viewportRef={mapViewport}
                />
              </div>
              <div
                className={cn(
                  "max-h-[66dvh] overflow-auto",
                  view === "map" && "sm:hidden",
                )}
              >
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-sm font-medium">
                  <label htmlFor="map-group-picker">Group</label>
                  <select
                    id="map-group-picker"
                    ref={groupPicker}
                    value={selectedGroup?.id ?? ""}
                    onChange={(event) =>
                      update({ group: event.target.value || null })
                    }
                    className="min-h-8 min-w-0 max-w-full rounded-control border border-border-strong bg-surface px-2 text-text"
                  >
                    <option value="">All groups</option>
                    {groups.map((group) => (
                      <option key={group.id} value={group.id}>
                        {group.name}
                      </option>
                    ))}
                  </select>
                </div>
                <EdgeTable
                  edges={edges}
                  byId={byId}
                  selected={selectedGroup?.id ?? null}
                  onClear={clearGroup}
                  issueEdges={issueEdges}
                />
              </div>
            </div>
            <GroupDetails
              repo={m.repo}
              group={selectedGroup}
              edges={edges}
              byId={byId}
              onClear={clearGroup}
            />
            <p role="status" className="sr-only">
              {selectedGroup
                ? `${selectedGroup.name} selected`
                : "No group selected"}
            </p>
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
  return (
    <Overview
      analysis={analysis.data}
      hasPreAi={found.hasPreAi}
      verdicts={
        found.others.length > 0 || found.hasPreAi
          ? ([found.current, ...found.others].find((s) => s.snapshot === "head")
              ?.verdicts ?? null)
          : null
      }
    />
  );
}
