import type { Dimension, DriftEvent, Group, Repo, TopFinding, VerdictWord } from "./types";

export const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Camera moves on the map: DESIGN motion "slow"; a jump under reduced motion. */
export const CAMERA_MS = reduced ? 0 : 350;

export const fmt = (n: number | null | undefined): string =>
  n == null ? "–" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
export const pctText = (p: number): string => `${(p * 100).toFixed(p >= 0.995 ? 1 : 0)}th percentile`;
/** A percentile as the share above it: 0.998 → "top 0.2%". One decimal below 1%, so 99.8th and 99.9th stay apart.
    `of` names the peer group ("Java files"); percentiles are never repo-wide, so the default avoids "in the repo". */
export const topText = (p: number, of?: string): string => {
  const top = (1 - p) * 100;
  if (top < 0.05) return of ? `highest of all ${of}` : "the highest of its peers";
  return `top ${top < 1 ? top.toFixed(1) : Math.round(top)}%${of ? ` of ${of}` : ""}`;
};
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

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** When drift counts from, from corpus.yaml's `cutoff` (the data carries it): "March 2025" or, short,
    "Mar 2025". Null when the data has no cutoff. */
export function since(r: Repo, short = false): string | null {
  const m = /^(\d{4})-(\d{2})/.exec(r.cutoff ?? "");
  if (!m) return null;
  const name = MONTHS[Number(m[2]) - 1];
  if (!name) return null;
  return `${short ? name.slice(0, 3) : name} ${m[1]}`;
}

const VERB: Record<VerdictWord, string> = {
  worse: "got worse",
  better: "improved",
  unchanged: "is unchanged",
  mixed: "is mixed",
};
const BOTH: Record<VerdictWord, string> = {
  worse: "structure and change risk both got worse",
  better: "structure and change risk both improved",
  unchanged: "structure and change risk are unchanged",
  mixed: "structure and change risk are both mixed",
};
/** Most telling first: what got worse, then better, mixed, unchanged. */
const ORDER: VerdictWord[] = ["worse", "better", "mixed", "unchanged"];

/** The drift verdict as one sentence, generated from the data so every page says the same thing:
    "Since March 2025, change risk got worse; structure is unchanged." */
export function driftHeadline(r: Repo): string {
  const when = since(r);
  if (!r.drift || !when) return "No earlier snapshot to compare with yet.";
  const s = verdictOf(r, "structure");
  const c = verdictOf(r, "change_risk");
  if (s === c) return `Since ${when}, ${BOTH[s]}.`;
  const [a, b] = (
    [
      ["change_risk", c],
      ["structure", s],
    ] as [Dimension, VerdictWord][]
  ).sort((x, y) => ORDER.indexOf(x[1]) - ORDER.indexOf(y[1]));
  return `Since ${when}, ${DIM[a[0]].toLowerCase()} ${VERB[a[1]]}; ${DIM[b[0]].toLowerCase()} ${VERB[b[1]]}.`;
}

/** "2025-02-28" → "28 Feb 2025": dates readers without a coding background can follow (hashes stay secondary). */
export function fmtDate(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month.slice(0, 3)} ${m[1]}` : null;
}

/** What was compared, in dates first: "Code from 28 Feb 2025 compared with 27 Nov 2026 · it grew from 271,144 to
    548,903 lines (2.0×)". The commit hashes are returned separately for a small, secondary reference. */
export function driftContext(r: Repo): { text: string; commits: string } | null {
  if (!r.preSha || !r.pre) return null;
  const a = r.pre.lines;
  const b = totalLines(r);
  const from = fmtDate(r.preCommitted) ?? short(r.preSha);
  const to = fmtDate(r.committed) ?? short(r.sha);
  const size = a > 0 ? ` (${(b / a).toFixed(1)}×)` : "";
  const grew =
    b >= a ? `it grew from ${fmt(a)} to ${fmt(b)} lines${size}` : `it shrank from ${fmt(a)} to ${fmt(b)} lines`;
  return { text: `Code from ${from} compared with ${to} · ${grew}`, commits: `${short(r.preSha)} → ${short(r.sha)}` };
}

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
  oversized_split: (e) => `${e.name} is no longer oversized (was ${fmt(e.before)} lines)`,
  oversized_left: (e) => `${e.name} left the oversized set`,
  hotspot_entered: (e) => `${e.name} became a hotspot`,
  hotspot_left: (e) => `${e.name} is no longer a hotspot`,
  rule_violations_up: (e) => `Rule breaches rose from ${e.before} to ${e.after}`,
  rule_violations_down: (e) => `Rule breaches fell from ${e.before} to ${e.after}`,
};
export const eventText = (e: DriftEvent): string => KIND[e.kind]?.(e) ?? e.kind;

/** A measure's relative change for display: "+25.7%", "−5.9%", "new" when it starts from zero. */
export function pctChange(before: number, after: number): string {
  if (before === 0) return after === 0 ? "0%" : "new";
  const p = ((after - before) / before) * 100;
  return `${p >= 0 ? "+" : "−"}${Math.abs(p).toFixed(1)}%`;
}

/** Why a dimension got its verdict, from the analyzer's band: "No measure moved more than 10%." */
export function verdictRule(v: VerdictWord, band: number): string {
  const b = `${Math.round(band * 100)}%`;
  switch (v) {
    case "worse":
      return `A measure rose more than ${b} per 1,000 lines.`;
    case "better":
      return `A measure fell more than ${b} per 1,000 lines.`;
    case "mixed":
      return `Measures moved more than ${b} in both directions.`;
    default:
      return `No measure moved more than ${b} per 1,000 lines.`;
  }
}

export const MEASURE: Record<string, [string, string, (v: number) => string]> = {
  modules_in_cycles: ["Modules inside a cycle", "share of modules", (v) => `${(v * 100).toFixed(0)}%`],
  oversized: ["Oversized components", "per 1,000 lines", (v) => v.toFixed(3)],
  hotspots: ["Hotspots", "per 1,000 lines", (v) => v.toFixed(3)],
};
