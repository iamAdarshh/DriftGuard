import { Activity, Box, ClipboardCheck, Inbox, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { factText, findingUrl, LABELS } from "../lib/findings";
import type { Analysis, Finding } from "../types/analysis";

/* "Fix first": the ranked findings (at most 5), facts first (finding-copy skill). */

const ICONS: Record<Finding["type"], typeof Activity> = {
  dependency_cycle: RefreshCw,
  hotspot: Activity,
  project_rule: ClipboardCheck,
  oversized_component: Box,
};

export function FindingList({ analysis }: { analysis: Analysis }) {
  const byId = new Map(analysis.findings.map((f) => [f.id, f]));
  const ranked = analysis.ranking
    .map((id) => byId.get(id))
    .filter((f): f is Finding => f !== undefined);

  if (ranked.length === 0)
    return (
      <div className="flex items-start gap-3 p-4">
        <Inbox
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-text-2"
        />
        <div className="grid gap-1">
          <p className="font-semibold">No findings in this analysis</p>
          <p className="text-text-2">
            The detectors (cycles, hotspots, project rules, oversized
            components) have not run on this snapshot yet. The module map and
            its numbers are already measured.
          </p>
        </div>
      </div>
    );

  return (
    <ol aria-label="Ranked findings">
      {ranked.map((f, i) => {
        const Icon = ICONS[f.type];
        return (
          <li
            key={f.id}
            className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-baseline gap-2 border-t border-border px-4 py-2 first:border-t-0"
          >
            <span className="font-mono text-base font-semibold text-text-2">
              {i + 1}
            </span>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Link
                to={
                  findingUrl(analysis.meta.repo, f.id) +
                  (analysis.meta.snapshot === "pre_ai"
                    ? "?snapshot=pre_ai"
                    : "")
                }
                className="text-sm font-semibold wrap-anywhere"
              >
                {f.title}
              </Link>
              <p className="text-xs text-text-2 wrap-anywhere">
                {f.facts.slice(0, 2).map(factText).join("; ")}
              </p>
              <span className="inline-flex min-h-5.5 items-center gap-1 rounded border border-border px-2 text-xs text-text-2 xl:ml-auto">
                <Icon aria-hidden="true" className="size-3.5" />
                {LABELS[f.label]}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
