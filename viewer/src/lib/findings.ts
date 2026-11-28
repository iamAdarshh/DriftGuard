import type { Finding } from "../types/analysis";

/* Wording for findings (finding-copy skill): labels, tactic names, fact names. */

export const LABELS: Record<Finding["label"], string> = {
  project_rule_violated: "Project rule violated",
  structural_observation: "Structural observation",
  maintenance_hypothesis: "Maintenance hypothesis",
};

export const TYPES: Record<Finding["type"], string> = {
  dependency_cycle: "Dependency cycle",
  hotspot: "Maintenance hotspot",
  project_rule: "Documented project rule",
  oversized_component: "Oversized component",
};

/** Modifiability tactics (Bass, Clements & Kazman) as PLAN §4.3 names them. */
export const TACTICS: Record<string, string> = {
  split_module: "Split module",
  increase_cohesion: "Increase cohesion",
  encapsulate: "Encapsulate",
  use_an_intermediary: "Use an intermediary",
  restrict_dependencies: "Restrict dependencies",
  abstract_common_services: "Abstract common services",
  defer_binding: "Defer binding",
  none: "No tactic",
  insufficient_evidence: "Insufficient evidence",
};

/** "incoming_references" -> "incoming references" (fallback for unknown facts) */
export const factName = (name: string) => name.replace(/_/g, " ");

type Fact = Finding["facts"][number];

/** Plain wording per fact the detectors emit: [singular, plural]. */
const FACT_LABELS: Record<string, [string, string]> = {
  file_churn: ["line changed in 12 months", "lines changed in 12 months"],
  method_branches: [
    "branch in its largest method",
    "branches in its largest method",
  ],
  qualifying_commits: ["commit in 12 months", "commits in 12 months"],
  incoming_references: [
    "reference from other modules",
    "references from other modules",
  ],
  loc: ["line", "lines"],
  module_count: ["module in the cycle", "modules in the cycle"],
  outside_modules: [
    "other module depends on the cycle",
    "other modules depend on the cycle",
  ],
  type_only_hops: ["type-only link", "type-only links"],
  witness_file_commits: [
    "commit to its example files",
    "commits to its example files",
  ],
  forbidden_uses: ["forbidden import", "forbidden imports"],
};

export type FactParts = { value: string; label: string; note: string | null };

/**
 * A fact as value + plain label + an optional note. The percentile is shown only
 * when it is notable (top half): "top 92%" says nothing.
 */
export function describeFact(f: Fact): FactParts {
  const notable =
    f.percentile !== null && f.percentile !== undefined && f.percentile >= 0.5;
  const note = notable
    ? `top ${Math.max(1, Math.round((1 - (f.percentile as number)) * 100))}%`
    : null;
  if (f.name === "in_maintainer_baseline")
    return {
      value: f.value ? "Listed" : "Not listed",
      label: "in the maintainers' own baseline",
      note: null,
    };
  const labels = FACT_LABELS[f.name];
  const label = labels
    ? labels[f.value === 1 ? 0 : 1]
    : f.unit || factName(f.name);
  return { value: f.value.toLocaleString("en-US"), label, note };
}

/** "742 references from other modules (top 1%)" */
export function factText(f: Fact): string {
  const { value, label, note } = describeFact(f);
  return `${value} ${label}${note ? ` (${note})` : ""}`;
}

export const findingUrl = (repo: string, id: string, snapshot?: string) =>
  `/${encodeURIComponent(repo)}/findings/${encodeURIComponent(id)}${snapshot === "pre_ai" ? "?snapshot=pre_ai" : ""}`;
