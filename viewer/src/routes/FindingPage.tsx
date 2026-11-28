import { Check, ExternalLink, Link2, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CitationLinks } from "../components/CitationLinks";
import { ModuleMap } from "../components/ModuleMap";
import { RepoData } from "../components/RepoData";
import { EmptyState, ErrorState, Skeleton } from "../components/states";
import { Button } from "../components/ui/button";
import { judgementCitations, sourceLink } from "../lib/citations";
import { useSource } from "../lib/data";
import { describeFact, LABELS, TACTICS, TYPES } from "../lib/findings";
import { exploreUrl, graphIndex } from "../lib/graph";
import { cn } from "../lib/utils";
import { findingEdgeIds } from "../lib/coupling";
import type { Analysis, Finding } from "../types/analysis";

/* DESIGN.md §2.4: facts → LLM judgement → evidence (code + mini graph) → why it
   matters → first step. Facts and evidence are deterministic; the judgement is
   always labelled and may be absent. */

type Evidence = Finding["evidence"][number];

function CodeExcerpt({ analysis, ev }: { analysis: Analysis; ev: Evidence }) {
  const { repo, sha } = analysis.meta;
  const source = useSource(repo, sha, ev.file, ev.start_line, ev.end_line);
  const upstream = sourceLink(analysis.meta, ev);
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2 font-mono text-xs text-text-2">
        <span className="truncate text-text">{ev.file}</span>
        <span className="shrink-0">
          lines {ev.start_line}–{ev.end_line}
        </span>
        {upstream && (
          <a
            href={upstream}
            className="ml-auto inline-flex shrink-0 items-center gap-1 font-sans text-sm"
          >
            Open at {sha.slice(0, 7)}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        )}
      </div>
      {source.status === "loading" && (
        <div role="status" className="grid gap-1 p-4">
          <span className="sr-only">Loading the source excerpt</span>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-4" />
          ))}
        </div>
      )}
      {source.status === "error" && (
        <p className="px-4 py-3 text-text-2">
          The source is not available locally (no clone of this repository).{" "}
          {upstream
            ? "Use the link above to read it at the pinned commit."
            : ""}
        </p>
      )}
      {source.status === "ready" && (
        <pre
          tabIndex={0}
          aria-label={`${ev.file}, lines ${source.data.start} to ${source.data.start + source.data.lines.length - 1}`}
          className="overflow-x-auto py-2 font-mono text-[13px] leading-relaxed"
        >
          {source.data.lines.map((line, i) => {
            const n = source.data.start + i;
            const cited = n >= ev.start_line && n <= ev.end_line;
            return (
              <div
                key={n}
                className={cn(
                  "grid grid-cols-[56px_1fr]",
                  cited && "bg-erosion-soft",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "pr-4 text-right select-none",
                    cited ? "font-semibold text-erosion" : "text-text-2",
                  )}
                >
                  {n}
                </span>
                <code className="pr-4 whitespace-pre">
                  {cited && <span className="sr-only">cited: </span>}
                  {line || " "}
                </code>
              </div>
            );
          })}
        </pre>
      )}
    </div>
  );
}

function FindingView({
  analysis,
  finding,
}: {
  analysis: Analysis;
  finding: Finding;
}) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState(0);
  const [cited, setCited] = useState<Evidence | null>(null);
  const [copied, setCopied] = useState(false);
  const index = graphIndex(analysis);
  const repo = analysis.meta.repo;
  const rank = (analysis.ranking as string[]).indexOf(finding.id);
  const nodes = useMemo(
    () =>
      finding.nodes
        .map((id) => index.byId.get(id))
        .filter((n) => n !== undefined),
    [finding, index],
  );
  const nodeSet = useMemo(() => new Set(finding.nodes), [finding]);
  const loopEdges = useMemo(
    () =>
      analysis.edges.filter(
        (e) =>
          e.level === finding.level && nodeSet.has(e.src) && nodeSet.has(e.dst),
      ),
    [analysis, finding, nodeSet],
  );
  const ev = cited ?? finding.evidence[selected];
  const tactics = finding.tactics ?? [];

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded border border-border px-2 py-0.5 text-text-2">
              {LABELS[finding.label]}
            </span>
            <span className="text-text-2">{TYPES[finding.type]}</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight">{finding.title}</h1>
          <p className="text-text-2">
            {rank >= 0
              ? `#${rank + 1} of ${analysis.findings.length}`
              : "Not in the Top 5"}{" "}
            · {index.byId.get(finding.group)?.name ?? finding.group}
          </p>
        </div>
        <div className="ml-auto flex gap-2 max-sm:ml-0">
          <Button asChild>
            <Link to={`/${encodeURIComponent(repo)}`}>Overview</Link>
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

      <div className="grid grid-cols-[minmax(320px,440px)_minmax(0,1fr)] items-start gap-6 max-xl:grid-cols-1">
        <section
          aria-label="What was measured and what it means"
          className="divide-y divide-border rounded-card border border-border bg-surface"
        >
          <div className="grid gap-2 p-4">
            <h2 className="text-sm font-semibold">Facts</h2>
            <ul className="grid gap-2">
              {finding.facts.map((f) => {
                const { value, label, note } = describeFact(f);
                return (
                  <li
                    key={f.name}
                    className="grid grid-cols-[auto_1fr] items-baseline gap-3"
                  >
                    <span className="font-mono text-lg font-semibold">
                      {value}
                    </span>
                    <span className="text-text-2">
                      {label}
                      {note && (
                        <span className="font-semibold text-text">
                          {" "}
                          · {note}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="grid gap-2 p-4">
            <h2 className="text-sm font-semibold">Interpretation</h2>
            {finding.judgement ? (
              <div className="grid gap-2 rounded-control bg-surface-2 p-3">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-text-2">
                  <Sparkles aria-hidden="true" className="size-3.5" />
                  LLM judgement · {finding.judgement.model}
                </span>
                <div className="grid gap-1">
                  <h3 className="text-xs font-semibold text-text-2">
                    Why it matters
                  </h3>
                  <p>
                    <span className="font-semibold">
                      {finding.judgement.maintenance_task.replace(
                        /[.\s]+$/,
                        "",
                      )}
                      .
                    </span>{" "}
                    {finding.judgement.interpretation}
                    <CitationLinks
                      meta={analysis.meta}
                      spans={judgementCitations(finding)}
                      onSelect={setCited}
                    />
                  </p>
                </div>
                {finding.judgement.effort && (
                  <div className="grid gap-1">
                    <h3 className="text-xs font-semibold text-text-2">
                      Effort of the first fix
                    </h3>
                    <p>
                      <span className="rounded border border-border px-1.5 py-0.5 text-xs font-semibold capitalize">
                        {finding.judgement.effort}
                      </span>{" "}
                      {finding.judgement.effort_reason}
                    </p>
                  </div>
                )}
                <div className="grid gap-1">
                  <h3 className="text-xs font-semibold text-text-2">
                    What is uncertain
                  </h3>
                  <p className="text-text-2">{finding.judgement.uncertainty}</p>
                </div>
              </div>
            ) : (
              <p className="text-text-2">
                No LLM judgement for this finding yet. The facts and evidence
                stand on their own.
              </p>
            )}
          </div>
          <div className="grid gap-2 p-4">
            <h2 className="text-sm font-semibold">First step</h2>
            <p className="[overflow-wrap:anywhere]">
              {finding.judgement?.first_inspection ?? finding.first_inspection}
            </p>
            {tactics.length > 0 && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-text-2">
                {tactics.map((t) => (
                  <span
                    key={t}
                    className="rounded border border-border px-2 py-0.5 text-text"
                  >
                    {TACTICS[t] ?? t}
                  </span>
                ))}
                <span>modifiability tactic (Bass, Clements &amp; Kazman)</span>
              </p>
            )}
          </div>
        </section>

        <section
          aria-labelledby="evidence-title"
          className="min-w-0 rounded-card border border-border bg-surface"
        >
          <div className="flex flex-wrap items-baseline gap-3 border-b border-border px-4 py-3">
            <h2 id="evidence-title" className="text-base font-semibold">
              Evidence
            </h2>
            <span className="text-text-2">
              {finding.evidence.length}{" "}
              {finding.evidence.length === 1 ? "location" : "locations"} ·
              pinned at{" "}
              <span className="font-mono">{analysis.meta.sha.slice(0, 7)}</span>
            </span>
          </div>
          {nodes.some((n) => n.position) && (
            <div className="border-b border-border bg-bg p-2 max-sm:hidden">
              <ModuleMap
                groups={nodes}
                edges={loopEdges}
                issueEdges={findingEdgeIds(analysis, finding, finding.level)}
                threshold={1}
                selected={null}
                onSelect={(id) => id && navigate(exploreUrl(repo, id))}
                label={`The ${nodes.length} ${finding.level}s of this finding and their dependencies`}
              />
            </div>
          )}
          <div
            role="tablist"
            aria-label="Evidence locations"
            className="flex flex-wrap gap-2 border-b border-border px-4 py-3"
          >
            {finding.evidence.map((e, i) => (
              <button
                key={`${e.file}:${e.start_line}`}
                type="button"
                role="tab"
                aria-selected={i === selected && !cited}
                onClick={() => {
                  setSelected(i);
                  setCited(null);
                }}
                className={cn(
                  "cursor-pointer rounded-control border px-3 py-1 text-sm transition-colors duration-(--duration-fast)",
                  i === selected && !cited
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-border bg-surface hover:bg-surface-2",
                )}
              >
                {e.file.split("/").pop()}:{e.start_line}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {ev && (
              <CodeExcerpt
                key={`${ev.file}:${ev.start_line}:${ev.end_line}`}
                analysis={analysis}
                ev={ev}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export function FindingPage() {
  const { id = "" } = useParams();
  return (
    <RepoData>
      {(analysis) => {
        const finding = analysis.findings.find((f) => f.id === id);
        if (!finding)
          return analysis.findings.length === 0 ? (
            <EmptyState title="No findings in this analysis">
              <p>
                The detectors have not run on this snapshot yet.{" "}
                <Link to={`/${encodeURIComponent(analysis.meta.repo)}`}>
                  Back to the overview
                </Link>
                .
              </p>
            </EmptyState>
          ) : (
            <ErrorState
              title="This finding is not in the current analysis"
              error={{
                name: "DataError",
                message: `No finding with id ${id}. It may have been fixed or renamed.`,
                status: 404,
              }}
              retry={() => window.history.back()}
            />
          );
        return <FindingView analysis={analysis} finding={finding} />;
      }}
    </RepoData>
  );
}
