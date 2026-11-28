import { ArrowRight, CircleAlert, CircleCheck, History } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { VerdictPair } from "../components/VerdictBadge";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { useIndex } from "../lib/data";
import { DIMENSION_NAMES, type SnapshotSummary } from "../lib/index-types";
import {
  languageLabel,
  languageName,
  type RepoSummary,
  summariseRepos,
  totalLines,
} from "../lib/repos";
import { formatLines, formatPercent } from "../lib/utils";

/* DESIGN.md §2.1: one row per repo. Everything shown is measured; findings and
   verdicts appear once the detectors and the drift comparison produce them. */

function GroupStrip({ snapshot }: { snapshot: SnapshotSummary }) {
  const shown = snapshot.groups.filter((g) => g.lines > 0);
  const largest = shown[0];
  return (
    <div className="grid gap-1">
      <div
        aria-hidden="true"
        className="flex h-3 gap-px overflow-hidden rounded-[3px] bg-border"
      >
        {shown.map((g, i) => (
          <span
            key={g.id}
            title={`${g.name}: ${formatLines(g.lines)} lines`}
            className={i % 2 === 0 ? "bg-edge-strong" : "bg-edge"}
            style={{ flexGrow: g.lines }}
          />
        ))}
      </div>
      <p className="flex justify-between gap-4 text-xs text-text-2">
        <span>
          {snapshot.groups.length} groups · {snapshot.modules} modules
        </span>
        {largest && (
          <span className="truncate">
            largest: {largest.name} ({formatLines(largest.lines)})
          </span>
        )}
      </p>
    </div>
  );
}

function Coverage({ snapshot }: { snapshot: SnapshotSummary }) {
  return (
    <ul className="grid gap-0.5">
      {snapshot.coverage.map((c) => {
        const below = c.ratio !== null && c.ratio < c.target;
        const Icon = below ? CircleAlert : CircleCheck;
        return (
          <li key={c.language} className="flex items-center gap-1.5 text-sm">
            <Icon
              aria-hidden="true"
              className={`size-3.5 ${below ? "text-erosion" : "text-healthy"}`}
            />
            <span>
              {languageName(c.language)}{" "}
              <span className="font-semibold">{formatPercent(c.ratio)}</span>
            </span>
            <span className="sr-only">
              {below ? "below" : "meets"} the {formatPercent(c.target)} target
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function RepoRow({ repo }: { repo: RepoSummary }) {
  const s = repo.current;
  const lines = totalLines(s);
  return (
    <li className="border-t border-border first:border-t-0">
      <Link
        to={`/${encodeURIComponent(repo.repo)}`}
        aria-label={`${repo.name}: ${formatLines(lines)} lines, ${s.groups.length} groups${
          s.verdicts
            ? `; since March 2025 ${s.verdicts
                .map(
                  (v) =>
                    `${DIMENSION_NAMES[v.dimension].toLowerCase()} ${v.verdict}`,
                )
                .join(", ")}`
            : ""
        }`}
        className="group grid grid-cols-[minmax(215px,1.1fr)_minmax(200px,1.6fr)_minmax(110px,0.7fr)_minmax(170px,1fr)_minmax(150px,1fr)_auto] items-center gap-6 px-6 py-4 text-text no-underline transition-colors duration-(--duration-fast) hover:bg-surface-2 max-lg:grid-cols-2 max-lg:gap-4"
      >
        <span className="grid gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold tracking-tight">
              {repo.name}
            </span>
            {s.role !== "delivery" && (
              <span className="rounded border border-border px-1.5 text-xs text-text-2">
                {s.role === "robustness"
                  ? "Robustness run"
                  : s.role === "evaluation"
                    ? "Evaluation"
                    : "Not in the corpus"}
              </span>
            )}
          </span>
          <span className="text-xs text-text-2">
            {languageLabel(s)} ·{" "}
            <span className="font-mono">{s.sha.slice(0, 7)}</span> ·{" "}
            {s.committed_at.slice(0, 10)}
          </span>
        </span>
        <span className="max-lg:col-span-2 max-lg:row-start-2">
          <GroupStrip snapshot={s} />
        </span>
        <span className="grid gap-1">
          <span className="text-xs text-text-2">Analysed</span>
          <span className="font-mono text-sm font-medium">
            {formatLines(lines)} lines
          </span>
          {s.stability ? (
            <span
              className="inline-flex items-center gap-1 text-xs text-text-2"
              title="Empty-cache runs, the last with one worker, compared byte for byte"
            >
              {s.stability.ratio === 1 && s.stability.top5Identical ? (
                <CircleCheck
                  aria-hidden="true"
                  className="size-3.5 text-healthy"
                />
              ) : (
                <CircleAlert
                  aria-hidden="true"
                  className="size-3.5 text-erosion"
                />
              )}
              Stable {formatPercent(s.stability.ratio)} ·{" "}
              {s.stability.identical} of {s.stability.runs} runs identical
              {s.stability.top5Identical ? ", same Top 5" : ", Top 5 differs"}
            </span>
          ) : (
            <span className="text-xs text-text-2">stability not measured</span>
          )}
          {!repo.hasPreAi && (
            <span className="text-xs text-text-2">Current snapshot only</span>
          )}
        </span>
        <span className="grid gap-1">
          <span className="inline-flex items-center gap-1 text-xs text-text-2">
            <History aria-hidden="true" className="size-3.5" />
            Since March 2025
          </span>
          {repo.current.verdicts ? (
            <VerdictPair verdicts={repo.current.verdicts} />
          ) : (
            <span className="text-xs text-text-2">
              {repo.hasPreAi ? "not compared yet" : "no earlier snapshot"}
            </span>
          )}
        </span>
        <span className="grid gap-1">
          <span className="text-xs text-text-2">Resolver coverage</span>
          <Coverage snapshot={s} />
        </span>
        <ArrowRight
          aria-hidden="true"
          className="size-4 text-text-2 transition-colors duration-(--duration-fast) group-hover:text-accent max-lg:hidden"
        />
      </Link>
    </li>
  );
}

export function Repos() {
  const index = useIndex();
  const [params, setParams] = useSearchParams();
  const all = summariseRepos(
    index.status === "ready" ? index.data.snapshots : [],
  );
  // The delivery repos are the report; robustness and other runs (fixtures,
  // local experiments) only check determinism, runtime and resolver coverage.
  const hasDelivery = all.some((r) => r.current.role === "delivery");
  const showOthers = !hasDelivery || params.get("include") === "all";
  const others = all.filter((r) => r.current.role !== "delivery");
  const shown = showOthers
    ? all
    : all.filter((r) => r.current.role === "delivery");
  return (
    <section aria-labelledby="repos-title" className="grid gap-6">
      <div className="grid gap-2">
        <h1 id="repos-title" className="text-xl font-bold tracking-tight">
          Repositories
        </h1>
        <p className="max-w-[70ch] text-text-2">
          Each repository is parsed at a pinned commit and resolved without
          guessing. Open one to see its modules and what to fix first.
        </p>
      </div>

      {index.status === "loading" && (
        <Loading label="Loading analysed repositories" />
      )}
      {index.status === "error" && (
        <ErrorState
          title="Could not load the list of repositories"
          error={index.error}
          retry={index.retry}
        />
      )}
      {index.status === "ready" && index.data.snapshots.length === 0 && (
        <EmptyState title="No analysis results yet">
          <p>
            Nothing was found in{" "}
            <code className="font-mono">{index.data.results}</code>. Run{" "}
            <code className="font-mono">uv run driftguard analyze artemis</code>{" "}
            in <code className="font-mono">analyzer/</code>, then reload.
          </p>
        </EmptyState>
      )}
      {index.status === "ready" && index.data.snapshots.length > 0 && (
        <>
          {hasDelivery && others.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 justify-self-start text-sm">
              <input
                type="checkbox"
                checked={showOthers}
                onChange={(e) =>
                  setParams(e.target.checked ? { include: "all" } : {}, {
                    replace: true,
                  })
                }
                className="size-4 accent-accent"
              />
              Include robustness and other runs ({others.length})
            </label>
          )}
          <ul
            aria-label="Analysed repositories"
            className="rounded-card border border-border bg-surface"
          >
            {shown.map((r) => (
              <RepoRow key={r.repo} repo={r} />
            ))}
          </ul>
          <p className="text-xs text-text-2">
            Coverage = resolved / (resolved + ambiguous + unresolved), external
            libraries left out. Targets: Java 95%, TypeScript 90%.
          </p>
        </>
      )}
    </section>
  );
}
