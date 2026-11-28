import { CircleAlert, CircleCheck, CircleMinus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ModuleMap } from "../components/ModuleMap";
import { driftOnMap } from "../lib/drift-map";
import { defaultThreshold } from "../lib/map";
import { EmptyState, ErrorState, Loading } from "../components/states";
import { Button } from "../components/ui/button";
import { useAnalysis, useDriftFile, useIndex, useMatch } from "../lib/data";
import {
  type ArrowChange,
  computeDrift,
  type Drift as DriftData,
  type MutualPair,
} from "../lib/drift";
import type {
  DimensionVerdict,
  DriftCount,
  DriftEvent,
  DriftFile,
} from "../lib/drift-file";
import { findingUrl } from "../lib/findings";
import { exploreUrl } from "../lib/graph";
import { displayName, languageName, summariseRepos } from "../lib/repos";
import { cn, formatLines } from "../lib/utils";
import type { Analysis } from "../types/analysis";

/* DESIGN.md §2.5 / PLAN §8: changes since the pre_ai snapshot, renames followed.
   Verdicts and classified changes come from the analyzer's drift stage
   (drift-<sha>.json, D6); the arrow table and two-way pairs below are the
   viewer's own measurements of the same two analyses. */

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

const DIMENSION = {
  structure: "Structure",
  change_risk: "Change risk",
} as const;
const VERDICT = {
  better: "Better",
  worse: "Worse",
  mixed: "Mixed",
  unchanged: "Unchanged",
} as const;

function verdictTone(v: DimensionVerdict): Tone {
  if (v.verdict === "worse") return "erosion";
  if (v.verdict === "better") return "healthy";
  return "neutral";
}

const MEASURE: Record<string, string> = {
  modules_in_cycles: "Modules in cycles",
  oversized: "Oversized components",
  rule_violations: "Rule violations",
  hotspots: "Hotspots",
};
const TREND_LABEL = {
  better: "Better",
  worse: "Worse",
  unchanged: "Unchanged",
} as const;

function Verdicts({ verdicts }: { verdicts: DimensionVerdict[] }) {
  return (
    <section
      aria-label="Verdict per dimension"
      className="grid grid-cols-2 divide-x divide-border rounded-card border border-border bg-surface max-sm:grid-cols-1 max-sm:divide-x-0 max-sm:divide-y"
    >
      {verdicts.map((v) => (
        <div key={v.dimension} className="grid content-start gap-2 p-4">
          <span className="text-xs text-text-2">{DIMENSION[v.dimension]}</span>
          <span>
            <Chip tone={verdictTone(v)}>{VERDICT[v.verdict]}</Chip>
          </span>
          <ul
            aria-label={`Measures behind the ${DIMENSION[v.dimension].toLowerCase()} verdict`}
            className="grid gap-1"
          >
            {v.measures.map((m) => (
              <li
                key={m.name}
                className="flex flex-wrap items-baseline justify-between gap-x-3"
              >
                <span className="text-sm">{MEASURE[m.name] ?? m.name}</span>
                <span className="flex items-baseline gap-2">
                  <span className="font-mono text-xs text-text-2">
                    {m.unit === "share_of_modules"
                      ? `${pct(m.before)} → ${pct(m.after)} of modules`
                      : `${per1k(m.before)} → ${per1k(m.after)} per 1k lines`}
                  </span>
                  <span className="text-xs font-semibold">
                    {TREND_LABEL[m.trend]}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <span className="text-xs text-text-2">
            {fmt(v.improvements)}{" "}
            {v.improvements === 1 ? "improvement" : "improvements"} and{" "}
            {fmt(v.erosions)} {v.erosions === 1 ? "erosion" : "erosions"} listed
            below
          </span>
        </div>
      ))}
    </section>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const per1k = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 3 });

function FindingRow({
  label,
  count,
  note,
}: {
  label: string;
  count: DriftCount;
  note?: ReactNode;
}) {
  return (
    <tr className="border-t border-border">
      <th scope="row" className="px-4 py-2 text-left font-normal">
        {label}
        {note && <span className="block text-xs text-text-2">{note}</span>}
      </th>
      <td className="px-4 py-2 text-right font-mono text-xs">
        {fmt(count.before)}
      </td>
      <td className="px-4 py-2 text-right font-mono text-xs">
        {fmt(count.after)}
      </td>
      <td className="px-4 py-2 text-right font-mono text-xs text-text-2">
        {per1k(count.before_per_1k)} → {per1k(count.after_per_1k)}
      </td>
    </tr>
  );
}

function FindingCounts({ file }: { file: DriftFile }) {
  const s = file.summary;
  const documented = s.rule_documented;
  const ruleNote =
    documented && !(documented[0] && documented[1])
      ? `The rule was not documented ${documented[0] ? "now" : "before March 2025"}, so the counts are not compared.`
      : undefined;
  return (
    <section
      aria-labelledby="finding-counts-title"
      className="rounded-card border border-border bg-surface"
    >
      <div className="border-b border-border px-4 py-3">
        <h2 id="finding-counts-title" className="text-base font-semibold">
          Findings before and now
        </h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">
            Findings at both snapshots, and per 1,000 analysed lines
          </caption>
          <thead>
            <tr className="text-xs text-text-2">
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Measure
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Before
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Now
              </th>
              <th scope="col" className="px-4 py-2 text-right font-medium">
                Per 1k lines
              </th>
            </tr>
          </thead>
          <tbody>
            <FindingRow label="Dependency cycles" count={s.cycles} />
            <FindingRow label="Modules in cycles" count={s.modules_in_cycles} />
            <FindingRow
              label="Hotspots"
              count={s.hotspots}
              note="the top 10% of files at each snapshot"
            />
            <FindingRow label="Oversized components" count={s.oversized} />
            <FindingRow
              label="Documented-rule violations"
              count={s.rule_violations}
              note={ruleNote}
            />
            {s.baseline_violations && (
              <FindingRow
                label="Violations in the maintainers' baseline"
                count={s.baseline_violations}
              />
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const EVENT_LABEL: Record<DriftEvent["kind"], string> = {
  cycle_appeared: "Cycle appeared",
  cycle_grew: "Cycle grew",
  cycle_shrank: "Cycle shrank",
  cycle_broken: "Cycle broken",
  rule_violations_up: "Rule violations up",
  rule_violations_down: "Rule violations down",
  oversized_entered: "Became oversized",
  oversized_grew: "Oversized and grew",
  oversized_split: "Oversized, now split or smaller",
  oversized_left: "No longer oversized (others grew)",
  hotspot_entered: "New hotspot",
  hotspot_left: "No longer a hotspot",
};
const CLASS_TONE = {
  erosion: "erosion",
  improvement: "healthy",
  neutral: "neutral",
} as const;
const CLASS_LABEL = {
  erosion: "Erosion",
  improvement: "Improvement",
  neutral: "Neutral",
} as const;

function eventMeasure(e: DriftEvent): string {
  if (e.kind.startsWith("cycle")) return `${e.before} → ${e.after} modules`;
  if (e.kind.startsWith("oversized"))
    return e.after === 0
      ? `${fmt(e.before)} lines, removed`
      : e.before === 0
        ? `${fmt(e.after)} lines, new code`
        : `${fmt(e.before)} → ${fmt(e.after)} lines`;
  if (e.kind.startsWith("rule")) return `${e.before} → ${e.after} uses`;
  return e.new_code ? "new code" : "existing code";
}

function EventGroup({
  kind,
  events,
  name,
  link,
}: {
  kind: DriftEvent["kind"];
  events: DriftEvent[];
  name: (id: string) => string;
  link: (e: DriftEvent) => string | null;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(0, 6);
  const first = events[0];
  const newCode = events.filter((e) => e.new_code).length;
  return (
    <li className="grid gap-2 border-t border-border px-4 py-3 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={CLASS_TONE[first.classification]}>
          {CLASS_LABEL[first.classification]}
        </Chip>
        <h3 className="text-sm font-semibold">{EVENT_LABEL[kind]}</h3>
        <span className="text-text-2">{fmt(events.length)}</span>
        {newCode > 0 && (
          <span className="text-xs text-text-2">
            {fmt(newCode)} in code added since March 2025
          </span>
        )}
      </div>
      <ul className="grid gap-1">
        {shown.map((e) => {
          const href = link(e);
          const label =
            e.nodes.length === 0
              ? "Whole repository"
              : e.nodes.length > 3
                ? `${e.nodes.slice(0, 3).map(name).join(", ")} and ${e.nodes.length - 3} more`
                : e.nodes.map(name).join(", ");
          return (
            <li
              key={e.id}
              className="flex flex-wrap items-baseline justify-between gap-x-3"
            >
              {href ? (
                <Link to={href} className="break-all">
                  {label}
                </Link>
              ) : (
                <span className="break-all">{label}</span>
              )}
              <span className="shrink-0 font-mono text-xs text-text-2">
                {eventMeasure(e)}
              </span>
            </li>
          );
        })}
      </ul>
      {events.length > 6 && (
        <div>
          <Button
            variant="ghost"
            className="min-h-7 px-2 text-xs"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show fewer" : `Show all ${fmt(events.length)}`}
          </Button>
        </div>
      )}
    </li>
  );
}

const KIND_ORDER = Object.keys(EVENT_LABEL) as DriftEvent["kind"][];

/** Names for both snapshots' node ids, and where each event links to. */
function useEventLinks(old: Analysis, neu: Analysis) {
  const repo = neu.meta.repo;
  const names = useMemo(
    () =>
      new Map([
        ...old.nodes.map((n) => [n.id, n.name] as const),
        ...neu.nodes.map((n) => [n.id, n.name] as const),
      ]),
    [old, neu],
  );
  const headFindings = useMemo(
    () => new Set(neu.findings.map((f) => f.id)),
    [neu],
  );
  const headNodes = useMemo(() => new Set(neu.nodes.map((n) => n.id)), [neu]);
  const link = (e: DriftEvent) => {
    const finding = e.findings.find((id) => headFindings.has(id));
    if (finding) return findingUrl(repo, finding);
    const node = e.nodes.find((id) => headNodes.has(id));
    return node ? exploreUrl(repo, node) : null;
  };
  return { name: (id: string) => names.get(id) ?? id, link };
}

// Most significant first: cycles, then rules, oversized components, hotspots;
// within a kind, the largest change.
const KIND_WEIGHT = (k: DriftEvent["kind"]) =>
  k.startsWith("cycle")
    ? 0
    : k.startsWith("rule")
      ? 1
      : k.startsWith("oversized")
        ? 2
        : 3;
const bySignificance = (a: DriftEvent, b: DriftEvent) =>
  KIND_WEIGHT(a.kind) - KIND_WEIGHT(b.kind) ||
  Math.abs(b.after - b.before) - Math.abs(a.after - a.before) ||
  a.id.localeCompare(b.id);

function TopChanges({
  file,
  old,
  neu,
}: {
  file: DriftFile;
  old: Analysis;
  neu: Analysis;
}) {
  const { name, link } = useEventLinks(old, neu);
  const columns = [
    ["improvement", "Top 3 improvements"],
    ["erosion", "Top 3 erosions"],
  ] as const;
  return (
    <section
      aria-label="Most significant changes"
      className="grid grid-cols-2 divide-x divide-border rounded-card border border-border bg-surface max-md:grid-cols-1 max-md:divide-x-0 max-md:divide-y"
    >
      {columns.map(([cls, title]) => {
        const top = file.events
          .filter((e) => e.classification === cls)
          .sort(bySignificance)
          .slice(0, 3);
        return (
          <div key={cls} className="grid content-start gap-2 p-4">
            <div className="flex items-center gap-2">
              <Chip tone={CLASS_TONE[cls]}>{CLASS_LABEL[cls]}</Chip>
              <h2 className="text-sm font-semibold">{title}</h2>
            </div>
            {top.length === 0 ? (
              <p className="text-text-2">None.</p>
            ) : (
              <ol className="grid gap-1">
                {top.map((e) => {
                  const href = link(e);
                  const label = `${EVENT_LABEL[e.kind]}: ${
                    e.nodes.length > 2
                      ? `${e.nodes.slice(0, 2).map(name).join(", ")} and ${e.nodes.length - 2} more`
                      : e.nodes.map(name).join(", ") || "whole repository"
                  }`;
                  return (
                    <li
                      key={e.id}
                      className="flex flex-wrap items-baseline justify-between gap-x-3"
                    >
                      {href ? (
                        <Link to={href} className="[overflow-wrap:anywhere]">
                          {label}
                        </Link>
                      ) : (
                        <span>{label}</span>
                      )}
                      <span className="shrink-0 font-mono text-xs text-text-2">
                        {eventMeasure(e)}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        );
      })}
    </section>
  );
}

const CLASS_FILTERS = ["all", "erosion", "improvement", "neutral"] as const;
const DIMENSION_FILTERS = ["all", "structure", "change_risk"] as const;

function Segmented<T extends string>({
  label,
  options,
  value,
  names,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  names: Record<T, string>;
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-control border border-border bg-bg p-0.5"
    >
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(o)}
          className={cn(
            "cursor-pointer rounded px-3 py-1 text-sm font-medium transition-colors duration-(--duration-fast)",
            value === o
              ? "bg-surface text-text shadow-1"
              : "text-text-2 hover:text-text",
          )}
        >
          {names[o]}
        </button>
      ))}
    </div>
  );
}

function Events({
  file,
  old,
  neu,
}: {
  file: DriftFile;
  old: Analysis;
  neu: Analysis;
}) {
  const { name, link } = useEventLinks(old, neu);
  const [params, setParams] = useSearchParams();
  const pick = <T extends string>(key: string, options: readonly T[]): T => {
    const v = params.get(key);
    return options.includes(v as T) ? (v as T) : options[0];
  };
  const cls = pick("class", CLASS_FILTERS);
  const dim = pick("dimension", DIMENSION_FILTERS);
  const set = (key: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v === "all") next.delete(key);
    else next.set(key, v);
    setParams(next, { replace: true });
  };
  const events = file.events.filter(
    (e) =>
      (cls === "all" || e.classification === cls) &&
      (dim === "all" || e.dimension === dim),
  );
  // one group per kind and class: "became oversized" is erosion for existing
  // code and neutral for code added since March 2025
  const byKind = KIND_ORDER.flatMap((k) =>
    (["erosion", "improvement", "neutral"] as const).map(
      (c) =>
        [
          k,
          events.filter((e) => e.kind === k && e.classification === c),
        ] as const,
    ),
  ).filter(([, list]) => list.length > 0);
  return (
    <section
      aria-labelledby="events-title"
      className="rounded-card border border-border bg-surface"
    >
      <div className="flex flex-wrap items-baseline gap-3 border-b border-border px-4 py-3">
        <h2 id="events-title" className="text-base font-semibold">
          What changed, and how it counts
        </h2>
        <span className="text-text-2">
          classified by fixed rules: drift isn&apos;t automatically bad
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Segmented
            label="Class of change"
            options={CLASS_FILTERS}
            value={cls}
            names={{
              all: "All",
              erosion: "Erosion",
              improvement: "Improvement",
              neutral: "Neutral",
            }}
            onChange={(v) => set("class", v)}
          />
          <Segmented
            label="Dimension"
            options={DIMENSION_FILTERS}
            value={dim}
            names={{
              all: "Both",
              structure: "Structure",
              change_risk: "Change risk",
            }}
            onChange={(v) => set("dimension", v)}
          />
        </div>
      </div>
      {byKind.length === 0 ? (
        <p className="px-4 py-3 text-text-2">
          {file.events.length === 0
            ? "No classified changes."
            : "No changes match these filters."}
        </p>
      ) : (
        <ul>
          {byKind.map(([kind, list]) => (
            <EventGroup
              key={`${kind}|${list[0].classification}`}
              kind={kind}
              events={list}
              name={name}
              link={link}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function DriftMap({ file, neu }: { file: DriftFile; neu: Analysis }) {
  const navigate = useNavigate();
  const groups = useMemo(
    () => neu.nodes.filter((n) => n.level === "group"),
    [neu],
  );
  const edges = useMemo(
    () => neu.edges.filter((e) => e.level === "group"),
    [neu],
  );
  const { diff, rows } = useMemo(() => driftOnMap(file, neu), [file, neu]);
  const threshold = useMemo(
    () => defaultThreshold(edges.map((e) => e.source_files)),
    [edges],
  );
  // a new arrow is always drawn, whatever its size
  const drawn = edges.filter(
    (e) => e.source_files >= threshold || diff.edges.has(e.id),
  );
  return (
    <section
      aria-labelledby="drift-map-title"
      className="rounded-card border border-border bg-surface"
    >
      <div className="flex flex-wrap items-baseline gap-3 border-b border-border px-4 py-3">
        <h2 id="drift-map-title" className="text-base font-semibold">
          Where it changed
        </h2>
        <span className="text-text-2">
          dashed: a dependency between groups that did not exist before ·
          orange: it is part of a cycle · marks above a group: its net drift
        </span>
      </div>
      <div className="grid">
        <div className="max-h-[70vh] overflow-auto border-b border-border bg-bg p-2 max-sm:hidden">
          <ModuleMap
            groups={groups}
            edges={drawn}
            threshold={1}
            selected={null}
            onSelect={(id) => id && navigate(exploreUrl(neu.meta.repo, id))}
            label={`Module groups of ${displayName(neu.meta.repo)} with their changes since March 2025`}
            diff={diff}
          />
        </div>
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">
              Changes per module group since March 2025, most eroded first
            </caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="text-xs text-text-2">
                <th scope="col" className="px-4 py-2 text-left font-medium">
                  Group
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Erosions
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Improvements
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  New module arrows out (in cycles)
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.group} className="border-t border-border">
                  <th scope="row" className="px-4 py-2 text-left font-normal">
                    <Link to={exploreUrl(neu.meta.repo, r.group)}>
                      {r.name}
                    </Link>
                  </th>
                  <td className="px-4 py-2 text-right font-mono text-xs">
                    {fmt(r.erosions)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-xs">
                    {fmt(r.improvements)}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-xs">
                    {fmt(r.newArrows)} ({fmt(r.newArrowsInCycles)})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="px-4 py-3 text-text-2">No group changed.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function DriftView({
  old,
  neu,
  drift,
  file,
  showMap,
}: {
  old: Analysis;
  neu: Analysis;
  drift: DriftData;
  file: DriftFile | null;
  showMap: boolean;
}) {
  const repo = neu.meta.repo;
  const appearedKept = drift.mutual.appeared.filter((p) => !p.withNewModule);
  const appearedNew = drift.mutual.appeared.filter((p) => p.withNewModule);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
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

      {file ? (
        <>
          <Verdicts verdicts={file.verdicts} />
          <TopChanges file={file} old={old} neu={neu} />
          {showMap && <DriftMap file={file} neu={neu} />}
          <FindingCounts file={file} />
          <Events file={file} old={old} neu={neu} />
        </>
      ) : (
        <p role="note" className="text-text-2">
          No verdicts yet: re-run{" "}
          <code className="font-mono">uv run driftguard compare {repo}</code> in{" "}
          <code className="font-mono">analyzer/</code> to classify the changes.
        </p>
      )}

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
            tone="erosion"
            chip="Erosion"
            pairs={appearedNew}
            show="after"
          />
        </div>
      </section>

      <ChangeTable changes={drift.changes} />

      <p className="text-xs text-text-2">
        Arrows of the older snapshot are mapped through the analyzer&apos;s
        rename matching before comparing, so a moved file is not counted as a
        new dependency. Improvement: a cycle broken or smaller, fewer rule
        violations, an oversized component split. Erosion: a new or larger
        cycle, more rule violations, existing code that grew oversized or became
        a hotspot. Code added since March 2025 and new arrows outside cycles are
        neutral. Because the repositories grew, the verdicts compare
        size-adjusted measures: the share of modules caught in cycles, and the
        rest per 1,000 lines. A measure counts as better or worse only when it
        moves by more than 10%.
      </p>
    </div>
  );
}

export function Drift({ showMap = true }: { showMap?: boolean }) {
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
  const hasFile = !!(pre && head?.drifts.includes(pre.sha));
  const file = useDriftFile(
    repo,
    hasFile ? (head?.sha ?? null) : null,
    hasFile ? (pre?.sha ?? null) : null,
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
  for (const r of [oldA, newA, match, ...(hasFile ? [file] : [])])
    if (r.status === "error")
      return (
        <ErrorState
          title="Could not load the comparison"
          error={r.error}
          retry={r.retry}
        />
      );
  if (
    !drift ||
    oldA.status !== "ready" ||
    newA.status !== "ready" ||
    (hasFile && file.status !== "ready")
  )
    return (
      <Loading
        label={`Loading both ${displayName(repo)} snapshots and their matching`}
        rows={4}
      />
    );
  return (
    <DriftView
      old={oldA.data}
      neu={newA.data}
      drift={drift}
      file={file.status === "ready" ? file.data : null}
      showMap={showMap}
    />
  );
}
