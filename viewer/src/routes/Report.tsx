import { Download, Printer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { RepoData } from "../components/RepoData";
import { ReportJudgements } from "../components/ReportJudgements";
import { Button } from "../components/ui/button";
import { VerdictBadge } from "../components/VerdictBadge";
import { sourceLink } from "../lib/citations";
import { useDriftFile } from "../lib/data";
import type { DriftFile } from "../lib/drift-file";
import { factText, findingUrl, LABELS, TACTICS, TYPES } from "../lib/findings";
import { DIMENSION_NAMES } from "../lib/index-types";
import { PROMPT_LABELS, type Mode } from "../lib/prompts";
import { downloadReport } from "../lib/report-export";
import type { Answer } from "../lib/report-judgements";
import {
  displayName,
  languageLabel,
  languageName,
  type RepoSummary,
  totalLines,
} from "../lib/repos";
import { formatLines, formatPercent } from "../lib/utils";
import type { Analysis, Finding } from "../types/analysis";

/* DESIGN.md §2.6: the same content in reading order, print-friendly, plus
   method and the AI ledger (PLAN §6.2: facts → interpretation → action →
   source). Measured facts and LLM text stay visibly apart (§9). */

const fmt = (n: number) => n.toLocaleString("en-US");
const money = (amount: number, currency: "USD" | "EUR") =>
  amount.toLocaleString("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 6,
  });

type LiveUsage = {
  finding_id: string;
  mode: Mode;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
};

function costLabel(entry: {
  cost_usd?: number | null;
  cost_eur?: number | null;
}) {
  if (entry.cost_usd != null) return money(entry.cost_usd, "USD");
  return entry.cost_eur != null ? money(entry.cost_eur, "EUR") : "—";
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-3 break-inside-avoid-page"
    >
      <h2 id={id} className="border-b border-border pb-1 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function FindingBlock({
  finding,
  rank,
  analysis,
}: {
  finding: Finding;
  rank: number;
  analysis: Analysis;
}) {
  const m = analysis.meta;
  const j = finding.judgement;
  const path =
    findingUrl(m.repo, finding.id) +
    (m.snapshot === "pre_ai" ? "?snapshot=pre_ai" : "");
  const tactics =
    j && j.tactic !== "none" ? [j.tactic] : (finding.tactics ?? []);
  return (
    <article className="grid gap-2 break-inside-avoid rounded-card border border-border bg-surface p-4 print:border-border-strong">
      <p className="text-xs text-text-2">
        #{rank} · {LABELS[finding.label]} · {TYPES[finding.type]} ·{" "}
        {finding.group.replace("group:", "")}
      </p>
      <h3 className="text-base font-semibold">
        <Link to={path}>{finding.title}</Link>
      </h3>
      <div className="grid gap-1">
        <h4 className="text-xs font-semibold text-text-2">Measured facts</h4>
        <ul className="grid gap-0.5 text-sm">
          {finding.facts.map((f) => (
            <li key={f.name}>{factText(f)}</li>
          ))}
        </ul>
      </div>
      <p className="text-sm [overflow-wrap:anywhere]">
        <span className="font-semibold">
          {j ? "First step (LLM)" : "First step"}{" "}
        </span>
        {j?.first_inspection ?? finding.first_inspection}
      </p>
      {tactics.length > 0 && (
        <p className="text-sm">
          <span className="font-semibold">Tactic: </span>
          {tactics.map((t) => TACTICS[t] ?? t).join(", ")}
        </p>
      )}
      <div className="grid gap-0.5 text-sm">
        <h4 className="text-xs font-semibold text-text-2">
          Evidence at {m.sha.slice(0, 7)}
        </h4>
        <ul className="grid gap-0.5 font-mono text-xs">
          {finding.evidence.map((e) => (
            <li
              key={`${e.file}:${e.start_line}`}
              className="[overflow-wrap:anywhere]"
            >
              <a
                href={sourceLink(m, e) ?? path + "#evidence-title"}
                className="inline-flex min-h-6 items-center"
              >
                {e.file}:{e.start_line}
                {e.end_line !== e.start_line ? `–${e.end_line}` : ""}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

function DriftSummary({ file }: { file: DriftFile }) {
  return (
    <div className="grid gap-2">
      {file.verdicts.map((v) => (
        <div key={v.dimension} className="flex flex-wrap items-center gap-3">
          <span className="w-28 font-semibold">
            {DIMENSION_NAMES[v.dimension]}
          </span>
          <VerdictBadge verdict={v.verdict} />
          <span className="text-sm text-text-2">
            {v.measures
              .map(
                (m) =>
                  `${m.name.replace(/_/g, " ")} ${
                    m.unit === "share_of_modules"
                      ? `${Math.round(m.before * 100)}% → ${Math.round(m.after * 100)}% of modules`
                      : `${m.before.toFixed(3)} → ${m.after.toFixed(3)} per 1k lines`
                  } (${m.trend})`,
              )
              .join("; ")}
          </span>
        </div>
      ))}
      <p className="text-xs text-text-2">
        Measures are size-adjusted: the share of modules in cycles, the rest per
        1,000 analysed lines; a measure moves when it changes by more than 10%.
        Code added since March 2025 is neutral.
      </p>
    </div>
  );
}

function ReportView({
  analysis,
  repo,
}: {
  analysis: Analysis;
  repo: RepoSummary;
}) {
  const m = analysis.meta;
  const [answers, setAnswers] = useState<Answer[]>();
  const [liveUsage, setLiveUsage] = useState<LiveUsage[]>([]);
  const hasRankedFindings = analysis.ranking.length > 0;
  useEffect(() => {
    if (!hasRankedFindings) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ repo: m.repo, sha: m.sha });
    void fetch(`/api/explain/usage?${query}`, { signal: controller.signal })
      .then(async (response) => (response.ok ? await response.json() : null))
      .then((value: unknown) => {
        if (Array.isArray(value)) setLiveUsage(value as LiveUsage[]);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [answers, hasRankedFindings, m.repo, m.sha]);
  const head = [repo.current, ...repo.others].find(
    (s) => s.snapshot === "head",
  );
  const pre = repo.others.find((s) => s.snapshot === "pre_ai");
  const withDrift =
    m.snapshot === "head" && !!pre && !!head?.drifts.includes(pre.sha);
  const drift = useDriftFile(
    m.repo,
    withDrift ? m.sha : null,
    withDrift ? (pre?.sha ?? null) : null,
  );
  const byId = new Map(analysis.findings.map((f) => [f.id, f]));
  const ranked = (analysis.ranking as string[])
    .map((id) => byId.get(id))
    .filter((f): f is Finding => f !== undefined);
  const groups = analysis.nodes
    .filter((n) => n.level === "group")
    .sort((a, b) => b.metrics.lines - a.metrics.lines);
  const modulesIn = (g: string) =>
    analysis.nodes.filter((n) => n.level === "module" && n.parent === g).length;
  const ranks = new Map(ranked.map(({ id }, index) => [id, index + 1]));
  const ledger = [
    ...(analysis.ai_ledger ?? []).map((entry) => ({
      ...entry,
      label:
        entry.purpose === "summary"
          ? "Summary"
          : `Judgement #${ranks.get(entry.finding_id ?? "") ?? "—"}`,
    })),
    ...liveUsage.map((entry) => ({
      ...entry,
      label: `${PROMPT_LABELS[entry.mode]} · #${ranks.get(entry.finding_id) ?? "—"}`,
      model: null,
      cached: false,
      cost_eur: null,
    })),
  ];
  const totals = (["USD", "EUR"] as const).flatMap((currency) => {
    const amounts = ledger.flatMap((entry) => {
      const amount = currency === "USD" ? entry.cost_usd : entry.cost_eur;
      return amount == null ? [] : [amount];
    });
    return amounts.length
      ? [
          money(
            amounts.reduce((sum, amount) => sum + amount, 0),
            currency,
          ),
        ]
      : [];
  });
  const stability = (head ?? repo.current).stability;

  return (
    <article className="mx-auto grid max-w-[900px] grid-cols-[minmax(0,1fr)] gap-8 [overflow-wrap:anywhere] print:max-w-none">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <p className="text-xs text-text-2">
              DriftGuard maintainability report
            </p>
            <h1 className="text-2xl font-bold tracking-tight">
              {displayName(m.repo)}
            </h1>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button
              onClick={() =>
                downloadReport(
                  analysis,
                  ranked,
                  answers,
                  drift.status === "ready" ? drift.data : undefined,
                  ledger.map(
                    (entry) =>
                      `${entry.label} · ${fmt(entry.input_tokens)} input tokens · ${fmt(entry.output_tokens)} output tokens · ${costLabel(entry)} · ${entry.cached ? "Cache hit" : "Generation"}`,
                  ),
                )
              }
            >
              <Download aria-hidden="true" />
              Download Markdown
            </Button>
            <Button onClick={() => window.print()}>
              <Printer aria-hidden="true" />
              Print or save as PDF
            </Button>
          </div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
          <dt className="text-text-2">Repository</dt>
          <dd>
            <a href={m.url}>{m.url.replace("https://", "")}</a>
          </dd>
          <dt className="text-text-2">Commit</dt>
          <dd className="font-mono">
            {m.sha} ({m.committed_at.slice(0, 10)},{" "}
            {m.snapshot === "head" ? "current" : "before March 2025"})
          </dd>
          <dt className="text-text-2">Analysed</dt>
          <dd>
            {formatLines(totalLines(m))} lines of {languageLabel(m)}
          </dd>
          <dt className="text-text-2">Tool</dt>
          <dd className="font-mono text-xs">{m.tool_version}</dd>
        </dl>
      </header>

      {drift.status === "ready" && (
        <Section id="drift" title="Since March 2025">
          <DriftSummary file={drift.data} />
        </Section>
      )}

      <Section
        id="fix-first"
        title={`Fix first: top ${ranked.length} of ${fmt(analysis.findings.length)} findings`}
      >
        {ranked.length === 0 ? (
          <p className="text-text-2">No findings in this analysis.</p>
        ) : (
          <div className="grid gap-3">
            {ranked.map((f, i) => (
              <FindingBlock
                key={f.id}
                finding={f}
                rank={i + 1}
                analysis={analysis}
              />
            ))}
          </div>
        )}
      </Section>

      <ReportJudgements analysis={analysis} onAnswers={setAnswers} />

      <Section id="modules" title="Module groups">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Module groups, largest first</caption>
          <thead>
            <tr className="text-xs text-text-2">
              <th scope="col" className="py-1 text-left font-medium">
                Group
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Modules
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Lines
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Commits
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                Coverage
              </th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id} className="border-t border-border">
                <th scope="row" className="py-1 text-left font-normal">
                  {g.name}
                </th>
                <td className="py-1 text-right font-mono text-xs">
                  {modulesIn(g.id)}
                </td>
                <td className="py-1 text-right font-mono text-xs">
                  {fmt(g.metrics.lines)}
                </td>
                <td className="py-1 text-right font-mono text-xs">
                  {fmt(g.metrics.commits)}
                </td>
                <td className="py-1 text-right font-mono text-xs">
                  {g.coverage
                    ? formatPercent(coverageRatio(g.coverage))
                    : "n/a"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="coverage" title="Resolver coverage">
        <ul className="grid gap-1 text-sm">
          {m.coverage.map((c) => (
            <li key={c.language}>
              {languageName(c.language)}: {formatPercent(c.coverage.ratio)}{" "}
              (target {formatPercent(c.target)}) · {fmt(c.coverage.resolved)}{" "}
              resolved, {fmt(c.coverage.ambiguous)} ambiguous,{" "}
              {fmt(c.coverage.unresolved)} unresolved,{" "}
              {fmt(c.coverage.external)} external (not counted)
            </li>
          ))}
        </ul>
        <p className="text-xs text-text-2">
          Coverage = resolved / (resolved + ambiguous + unresolved). Ambiguous
          references stay ambiguous and unresolved ones are reported, never
          guessed.
        </p>
      </Section>

      <Section id="method" title="Method">
        <ul className="grid list-disc gap-1 pl-5 text-sm">
          <li>
            Pipeline: repository → parse (tree-sitter) → resolve → model →
            deterministic detectors and ranking → LLM judge on the top five
            only.
          </li>
          <li>
            History: {fmt(m.history.commits)} qualifying commits since{" "}
            {m.history.since}; {fmt(m.history.excluded_bulk)} bulk commits (over
            50 files) and {fmt(m.history.excluded_bot)} bot commits left out.
          </li>
          <li>
            Ranking: documented-rule breaches first, then the average of two
            repo-relative percentiles (change activity, structural exposure); at
            most two per module group and per finding type in the top five.
          </li>
          <li>
            Branch points per method:{" "}
            {Object.entries(m.branch_rules)
              .map(([lang, rule]) => `${languageName(lang)} ${rule}`)
              .join(", ")}
            .
          </li>
          {stability && (
            <li>
              Repeatability: {stability.identical} of {stability.runs}{" "}
              empty-cache runs (the last with one worker) produced
              byte-identical output
              {stability.top5Identical ? " and the same top five" : ""}.
            </li>
          )}
          {m.timings && (
            <li>
              Runtime: {m.timings.total.toFixed(1)} s (
              {Object.entries(m.timings.stages)
                .map(([stage, t]) => `${stage} ${Number(t).toFixed(1)} s`)
                .join(", ")}
              ), {fmt(Math.round(m.timings.lines_per_second))} lines per second.
            </li>
          )}
          <li className="[overflow-wrap:anywhere]">
            Excluded paths:{" "}
            <span className="font-mono text-xs">{m.excludes.join(", ")}</span>
          </li>
        </ul>
      </Section>

      <Section id="ai-ledger" title="AI usage ledger">
        {ledger.length === 0 ? (
          <p className="text-text-2">No model was called for this analysis.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">
              Every LLM call for this analysis
            </caption>
            <thead>
              <tr className="text-xs text-text-2">
                <th scope="col" className="py-1 text-left font-medium">
                  Purpose
                </th>
                <th scope="col" className="py-1 text-left font-medium">
                  Model
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Tokens in / out
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Cost
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Cached
                </th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((e, i) => (
                <tr key={`${e.label}-${i}`} className="border-t border-border">
                  <th scope="row" className="py-1 text-left font-normal">
                    {e.label}
                  </th>
                  <td className="py-1 font-mono text-xs">{e.model ?? "—"}</td>
                  <td className="py-1 text-right font-mono text-xs">
                    {fmt(e.input_tokens)} / {fmt(e.output_tokens)}
                  </td>
                  <td className="py-1 text-right font-mono text-xs">
                    {costLabel(e)}
                  </td>
                  <td className="py-1 text-right text-xs">
                    {e.cached ? "yes" : "no"}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border-strong font-semibold">
                <th scope="row" className="py-1 text-left">
                  Total
                </th>
                <td />
                <td className="py-1 text-right font-mono text-xs">
                  {fmt(ledger.reduce((s, e) => s + e.input_tokens, 0))} /{" "}
                  {fmt(ledger.reduce((s, e) => s + e.output_tokens, 0))}
                </td>
                <td className="py-1 text-right font-mono text-xs">
                  {totals.length ? totals.join(" · ") : "—"}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </Section>
    </article>
  );
}

function coverageRatio(c: {
  resolved: number;
  ambiguous: number;
  unresolved: number;
}) {
  const all = c.resolved + c.ambiguous + c.unresolved;
  return all === 0 ? null : c.resolved / all;
}

export function Report() {
  return (
    <RepoData>
      {(analysis, repo) => (
        <ReportView
          key={`${analysis.meta.repo}:${analysis.meta.sha}`}
          analysis={analysis}
          repo={repo}
        />
      )}
    </RepoData>
  );
}
