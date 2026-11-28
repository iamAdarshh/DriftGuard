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

/** "incoming_references" -> "incoming references" */
export const factName = (name: string) => name.replace(/_/g, " ");

/** "3 modules in cycle", "17 references incoming (top 2%)" */
export function factText(f: Finding["facts"][number]): string {
  const pct =
    f.percentile === null || f.percentile === undefined
      ? ""
      : ` (top ${Math.max(1, Math.round((1 - f.percentile) * 100))}%)`;
  return `${f.value.toLocaleString("en-US")} ${f.unit}${pct}`;
}

export const findingUrl = (repo: string, id: string) =>
  `/${encodeURIComponent(repo)}/findings/${encodeURIComponent(id)}`;
