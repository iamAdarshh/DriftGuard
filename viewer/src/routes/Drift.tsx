import { CircleAlert, CircleCheck, CircleMinus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { Button } from "../components/ui/button";
import { useAnalysis, useIndex, useMatch } from "../lib/data";
import {
  type ArrowChange,
  computeDrift,
  type Drift as DriftData,
  type MutualPair,
} from "../lib/drift";
import { displayName, languageName, summariseRepos } from "../lib/repos";
import { cn, formatLines } from "../lib/utils";
import type { Analysis } from "../types/analysis";

/* DESIGN.md §2.5 / PLAN §8: measured changes since the pre_ai snapshot, renames
   followed. Classes follow the PLAN's rule for cycles only (new: erosion, broken:
   improvement); per-dimension verdicts come with the analyzer's drift stage. */

const fmt = (n: number) => n.toLocaleString("en-US");

function Before({
  label,
  before,
  after,
  note,
}: {
  label: string;
  before: ReactNode;
  after: ReactNode;
  note: ReactNode;
}) {
  return (
    <div className="grid content-start gap-1 p-4">
      <span className="text-xs text-text-2">{label}</span>
      <span className="flex items-baseline gap-2 font-mono text-lg font-semibold">
        <span className="text-base font-normal text-text-2">{before}</span>
        <span aria-hidden="true" className="text-text-2">
          →
        </span>
        <span className="sr-only">to</span>
        {after}
      </span>
      <span className="text-xs text-text-2">{note}</span>
    </div>
  );
}

type Tone = "erosion" | "healthy" | "neutral";
const TONE_ICON = {
  erosion: CircleAlert,
  healthy: CircleCheck,
  neutral: CircleMinus,
} as const;
const TONE_CLASS = {
  erosion: "bg-erosion-soft text-erosion",
  healthy: "bg-healthy-soft text-healthy",
  neutral: "bg-neutral-soft text-neutral",
} as const;

function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = TONE_ICON[tone];
  return (
    <span
      className={cn(
        "inline-flex h-5.5 items-center gap-1 rounded px-2 text-xs font-semibold whitespace-nowrap",
        TONE_CLASS[tone],
      )}
    >
      <Icon aria-hidden="true" className="size-3.5" />
      {children}
    </span>
  );
}

function PairList({
  title,
  tone,
  chip,
  pairs,
  show,
}: {
  title: string;
  tone: Tone;
  chip: string;
  pairs: MutualPair[];
  show: "before" | "after";
}) {
  const [all, setAll] = useState(false);
  const visible = all ? pairs : pairs.slice(0, 8);
  return (
    <section aria-label={title} className="grid content-start gap-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={tone}>{chip}</Chip>
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-text-2">{pairs.length}</span>
      </div>
      {pairs.length === 0 ? (
        <p className="text-text-2">None.</p>
      ) : (
        <ul className="grid gap-1">
          {visible.map((p) => {
            const [ab, ba] = p[show];
            return (
              <li
                key={`${p.a}|${p.b}`}
                className="flex flex-wrap items-baseline justify-between gap-x-3"
              >
                <span>
                  {p.aName} <span aria-hidden="true">⇄</span>
                  <span className="sr-only">and</span> {p.bName}
                </span>
                <span className="font-mono text-xs text-text-2">
                  {ab} / {ba} files {show === "before" ? "before" : "now"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {pairs.length > 8 && (
        <div>
          <Button
            variant="ghost"
            className="min-h-7 px-2 text-xs"
            onClick={() => setAll(!all)}
            aria-expanded={all}
          >
            {all ? "Show fewer" : `Show all ${pairs.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}

const KINDS = ["all", "added", "removed", "grown", "shrunk"] as const;
type Kind = (typeof KINDS)[number];

function ChangeTable({ changes }: { changes: ArrowChange[] }) {
  const [kind, setKind] = useState<Kind>("all");
  const [keptOnly, setKeptOnly] = useState(true);
  const [limit, setLimit] = useState(40);
  const rows = changes.filter(
    (c) =>
      (kind === "all" || c.kind === kind) && (!keptOnly || !c.withModuleChange),
  );
  return (
    <section
      aria-labelledby="changes-title"
      className="rounded-card border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <h2 id="changes-title" className="text-base font-semibold">
          Module arrows that changed
        </h2>
        <span className="text-text-2">{fmt(rows.length)} shown</span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={keptOnly}
              onChange={(e) => setKeptOnly(e.target.checked)}
              className="size-4 accent-accent"
            />
            Only modules that existed before
          </label>
          <div
            role="group"
            aria-label="Kind of change"
            className="inline-flex rounded-control border border-border bg-bg p-0.5"
          >
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "cursor-pointer rounded px-3 py-1 text-sm font-medium capitalize transition-colors duration-(--duration-fast)",
                  kind === k
                    ? "bg-surface text-text shadow-1"
                    : "text-text-2 hover:text-text",
                )}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Module arrows that changed between the two snapshots, largest change
            first
          </caption>
          <thead>
            <tr className="text-xs text-text-2">
              <th scope="col" className="px-4 py-2 text-left font-medium">
                From
              </th>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Uses
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Files before
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Files now
              </th>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Change
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((c) => (
              <tr
                key={`${c.kind}|${c.src}|${c.dst}`}
                className="border-t border-border hover:bg-surface-2"
              >
                <td className="px-4 py-2">{c.srcName}</td>
                <td className="px-4 py-2">{c.dstName}</td>
                <td className="px-4 py-2 text-right font-mono text-xs">
                  {c.before || "–"}
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs">
                  {c.after || "–"}
                </td>
                <td className="px-4 py-2 text-xs text-text-2">
                  {c.kind}
                  {c.withModuleChange && " (with a new or removed module)"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && (
        <p className="px-4 py-3 text-text-2">No changes of this kind.</p>
      )}
      {rows.length > limit && (
        <div className="border-t border-border px-4 py-2">
          <Button
            variant="ghost"
            className="min-h-7 px-2 text-xs"
            onClick={() => setLimit(limit + 100)}
          >
            Show {Math.min(100, rows.length - limit)} more of{" "}
            {fmt(rows.length - limit)}
          </Button>
        </div>
      )}
    </section>
  );
}

function DriftView({
  old,
  neu,
  drift,
}: {
  old: Analysis;
  neu: Analysis;
  drift: DriftData;
}) {
  const repo = neu.meta.repo;
  const appearedKept = drift.mutual.appeared.filter((p) => !p.withNewModule);
  const appearedNew = drift.mutual.appeared.filter((p) => p.withNewModule);
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-xl font-bold tracking-tight">
          {displayName(repo)} since March 2025
        </h1>
        <p className="flex flex-wrap items-center gap-x-2 text-text-2">
          <span className="font-mono">{old.meta.sha.slice(0, 7)}</span>
          <span>{old.meta.committed_at.slice(0, 10)}</span>
          <span aria-hidden="true">→</span>
          <span className="sr-only">to</span>
          <span className="font-mono">{neu.meta.sha.slice(0, 7)}</span>
          <span>{neu.meta.committed_at.slice(0, 10)}</span>
          <span aria-hidden="true">·</span>
          <span>renamed files followed</span>
        </p>
        {old.meta.tool_version !== neu.meta.tool_version && (
          <p role="note" className="text-erosion">
            The two snapshots were analysed with different tool versions (
            {old.meta.tool_version} vs {neu.meta.tool_version}); re-run{" "}
            <code className="font-mono">driftguard compare {repo}</code> before
            comparing.
          </p>
        )}
      </div>

      <section
        aria-label="Before and now"
        className="grid grid-cols-4 divide-x divide-border rounded-card border border-border bg-surface max-lg:grid-cols-2 max-lg:divide-x-0 max-sm:grid-cols-1"
      >
        <Before
          label="Lines analysed"
          before={formatLines(drift.lines.before)}
          after={formatLines(drift.lines.after)}
          note={drift.languages
            .map(
              (l) =>
                `${languageName(l.language)} ${formatLines(l.before)} → ${formatLines(l.after)}`,
            )
            .join(" · ")}
        />
        <Before
          label="Modules"
          before={drift.modules.before}
          after={drift.modules.after}
          note={`${drift.modules.added} new, ${drift.modules.removed} gone`}
        />
        <Before
          label="Module arrows"
          before={fmt(drift.arrows.before)}
          after={fmt(drift.arrows.after)}
          note={`${fmt(drift.arrows.added)} added, ${fmt(drift.arrows.removed)} removed (${drift.arrows.perThousandLines} per 1k lines); ${fmt(drift.arrows.betweenKeptModules)} between modules that existed before`}
        />
        <Before
          label="Classes"
          before={fmt(drift.classes.before)}
          after={fmt(drift.classes.after)}
          note={`${fmt(drift.classes.matched)} matched across snapshots, ${fmt(drift.files.renamed)} files renamed`}
        />
      </section>

      <section
        aria-labelledby="cycles-title"
        className="rounded-card border border-border bg-surface"
      >
        <div className="flex flex-wrap items-baseline gap-3 border-b border-border px-4 py-3">
          <h2 id="cycles-title" className="text-base font-semibold">
            Two-way dependencies between modules
          </h2>
          <span className="text-text-2">
            cycles of two modules: A uses B and B uses A
          </span>
        </div>
        <div className="grid grid-cols-3 divide-x divide-border max-lg:grid-cols-1 max-lg:divide-x-0 max-lg:divide-y">
          <PairList
            title="Appeared between existing modules"
            tone="erosion"
            chip="Erosion"
            pairs={appearedKept}
            show="after"
          />
          <PairList
            title="Broken"
            tone="healthy"
            chip="Improvement"
            pairs={drift.mutual.broken}
            show="before"
          />
          <PairList
            title="Appeared with a new module"
            tone="neutral"
            chip="Neutral"
            pairs={appearedNew}
            show="after"
          />
        </div>
      </section>

      <ChangeTable changes={drift.changes} />

      <p className="text-xs text-text-2">
        Arrows of the older snapshot are mapped through the analyzer&apos;s
        rename matching before comparing, so a moved file is not counted as a
        new dependency. Verdicts per dimension (Structure, Change risk) come
        with the drift stage of the analyzer.
      </p>
    </div>
  );
}

export function Drift() {
  const { repo = "" } = useParams();
  const index = useIndex();
  const found =
    index.status === "ready"
      ? summariseRepos(index.data.snapshots).find((r) => r.repo === repo)
      : undefined;
  const head = found
    ? ([found.current, ...found.others].find((s) => s.snapshot === "head") ??
      null)
    : null;
  const pre =
    found && head
      ? (found.others.find(
          (s) => s.snapshot === "pre_ai" && head.matches.includes(s.sha),
        ) ?? null)
      : null;

  const oldA = useAnalysis(repo, pre?.sha ?? null);
  const newA = useAnalysis(repo, pre ? (head?.sha ?? null) : null);
  const match = useMatch(
    repo,
    pre ? (head?.sha ?? null) : null,
    pre?.sha ?? null,
  );
  const drift = useMemo(
    () =>
      oldA.status === "ready" &&
      newA.status === "ready" &&
      match.status === "ready"
        ? computeDrift(oldA.data, newA.data, match.data)
        : null,
    [oldA, newA, match],
  );

  if (index.status === "loading") return <Loading label="Loading" rows={2} />;
  if (index.status === "error")
    return (
      <ErrorState
        title="Could not load the results"
        error={index.error}
        retry={index.retry}
      />
    );
  if (!found)
    return (
      <EmptyState title={`No results for “${repo}”`}>
        <p>
          <Link to="/">See the analysed repositories</Link>.
        </p>
      </EmptyState>
    );
  if (!head || !pre)
    return (
      <EmptyState title={`No comparison for ${displayName(repo)} yet`}>
        <p>
          Run{" "}
          <code className="font-mono">uv run driftguard compare {repo}</code> in{" "}
          <code className="font-mono">analyzer/</code>: it analyses the last
          commit before March 2025 and matches its files to the current
          snapshot. Then reload.{" "}
          <Link to={`/${encodeURIComponent(repo)}`}>Back to the overview</Link>.
        </p>
      </EmptyState>
    );
  for (const r of [oldA, newA, match])
    if (r.status === "error")
      return (
        <ErrorState
          title="Could not load the comparison"
          error={r.error}
          retry={r.retry}
        />
      );
  if (!drift || oldA.status !== "ready" || newA.status !== "ready")
    return (
      <Loading
        label={`Loading both ${displayName(repo)} snapshots and their matching`}
        rows={4}
      />
    );
  return <DriftView old={oldA.data} neu={newA.data} drift={drift} />;
}
