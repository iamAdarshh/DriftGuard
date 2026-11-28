import type { Dimension, DriftEvent, Group, Repo, TopFinding, VerdictWord } from "./types";

export const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Camera moves on the map: DESIGN motion "slow"; a jump under reduced motion. */
export const CAMERA_MS = reduced ? 0 : 350;

export const fmt = (n: number | null | undefined): string =>
  n == null ? "–" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
export const pctText = (p: number): string => `${(p * 100).toFixed(p >= 0.995 ? 1 : 0)}th percentile`;
export const short = (sha: string): string => sha.slice(0, 7);
export const totalLines = (r: Repo): number => r.languages.reduce((s, l) => s + l.lines, 0);
export const langName = (l: string): string => (l === "java" ? "Java" : l === "typescript" ? "TypeScript" : l);

export const REPO_NAME: Record<string, string> = { artemis: "Artemis", keycloak: "Keycloak", n8n: "n8n" };
export const repoName = (r: Repo): string => REPO_NAME[r.id] ?? r.name;

export const TYPE: Record<TopFinding["type"], string> = {
  hotspot: "Maintenance hotspot",
  oversized_component: "Oversized component",
  dependency_cycle: "Dependency cycle",
  project_rule: "Project rule breach",
};
export const LABEL: Record<string, string> = {
  maintenance_hypothesis: "Maintenance hypothesis",
  structural_observation: "Structural observation",
  project_rule_violated: "Project rule violated",
};
export const DIM: Record<Dimension, string> = { structure: "Structure", change_risk: "Change risk" };
const FACT: Record<string, string> = {
  method_branches: "Branches in its busiest method",
  qualifying_commits: "Commits touching the file, last 12 months",
  file_churn: "Lines changed, last 12 months",
  loc: "Lines of code",
  incoming_references: "References from other modules",
  forbidden_uses: "Forbidden imports on this line",
  module_count: "Modules in the cycle",
  outside_modules: "Modules outside the cycle",
  type_only_hops: "Type-only hops",
  witness_file_commits: "Commits touching the cycle's witness files",
};
export const factName = (n: string): string => FACT[n] ?? n.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
export const TACTIC: Record<string, string> = {
  restrict_dependencies: "Restrict dependencies",
  split_module: "Split module",
  increase_cohesion: "Increase semantic coherence",
  use_an_intermediary: "Use an intermediary",
  abstract_common_services: "Abstract common services",
};

export const groupMap = (r: Repo): Record<string, Group> => Object.fromEntries(r.groups.map((g) => [g.id, g]));
export const gname = (g: Group): string => (g.lane ? `${g.name} (${g.lane})` : g.name);
export const verdictOf = (r: Repo, d: Dimension): VerdictWord =>
  r.drift?.verdicts.find((v) => v.dimension === d)?.verdict ?? "unchanged";

export function factLine(t: TopFinding): string {
  const f = Object.fromEntries(t.facts.map((x) => [x.name, x.value]));
  switch (t.type) {
    case "hotspot":
      return `${fmt(f.qualifying_commits)} commits · ${fmt(f.method_branches)}-branch method`;
    case "oversized_component":
      return `${fmt(f.loc)} lines · ${fmt(f.incoming_references)} references in`;
    case "dependency_cycle":
      return `${fmt(f.module_count)} modules · ${fmt(f.witness_file_commits)} commits on witness files`;
    case "project_rule":
      return `${fmt(f.forbidden_uses)} forbidden imports${f.in_maintainer_baseline ? " · in maintainers' baseline" : ""}`;
  }
}
export const fixTitle = (t: TopFinding): string =>
  t.type === "dependency_cycle" ? `Cycle through ${t.cycleSize} modules` : (t.node ?? t.title);

const KIND: Record<string, (e: DriftEvent) => string> = {
  cycle_grew: (e) => `Cycle grew from ${e.before} to ${e.after} modules`,
  cycle_appeared: (e) => `New cycle across ${e.after} modules`,
  cycle_shrank: (e) => `Cycle shrank from ${e.before} to ${e.after} modules`,
  cycle_broken: () => "Cycle broken",
  oversized_grew: (e) => `${e.name} grew from ${fmt(e.before)} to ${fmt(e.after)} lines`,
  oversized_entered: (e) => `${e.name} became oversized at ${fmt(e.after)} lines`,
  oversized_split: (e) => `${e.name} was split (was ${fmt(e.before)} lines)`,
  oversized_left: (e) => `${e.name} left the oversized set`,
  hotspot_entered: (e) => `${e.name} became a hotspot`,
  hotspot_left: (e) => `${e.name} is no longer a hotspot`,
  rule_violations_up: (e) => `Rule breaches rose from ${e.before} to ${e.after}`,
  rule_violations_down: (e) => `Rule breaches fell from ${e.before} to ${e.after}`,
};
export const eventText = (e: DriftEvent): string => KIND[e.kind]?.(e) ?? e.kind;

export const MEASURE: Record<string, [string, string, (v: number) => string]> = {
  modules_in_cycles: ["Modules inside a cycle", "share of modules", (v) => `${(v * 100).toFixed(0)}%`],
  oversized: ["Oversized components", "per 1,000 lines", (v) => v.toFixed(3)],
  hotspots: ["Hotspots", "per 1,000 lines", (v) => v.toFixed(3)],
};
