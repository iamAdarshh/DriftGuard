/**
 * Shape of `drift-<pre_ai sha>.json`, written by the analyzer's drift stage
 * (`analyzer/driftguard/drift/compute.py`, D6). Classified events and verdicts
 * come only from there; the viewer never classifies drift itself.
 */

export type Classification = "improvement" | "erosion" | "neutral";
export type DriftDimension = "structure" | "change_risk";

export type DriftEvent = {
  id: string;
  kind:
    | "cycle_appeared"
    | "cycle_grew"
    | "cycle_shrank"
    | "cycle_broken"
    | "rule_violations_up"
    | "rule_violations_down"
    | "oversized_entered"
    | "oversized_grew"
    | "oversized_split"
    | "oversized_left"
    | "hotspot_entered"
    | "hotspot_left";
  classification: Classification;
  dimension: DriftDimension;
  /** head node ids; pre_ai ids for what no longer exists */
  nodes: string[];
  before: number;
  after: number;
  findings: string[];
  /** the node did not exist at pre_ai */
  new_code: boolean;
};

export type DriftCount = {
  before: number;
  after: number;
  before_per_1k: number;
  after_per_1k: number;
};

export type DriftMeasure = {
  /** e.g. "modules_in_cycles", "oversized", "rule_violations", "hotspots" */
  name: string;
  /** cycles: share of modules caught in them; the rest: per 1k analysed lines */
  unit: "per_1k_lines" | "share_of_modules";
  before: number;
  after: number;
  trend: "better" | "worse" | "unchanged";
};

export type DimensionVerdict = {
  dimension: DriftDimension;
  verdict: "better" | "worse" | "mixed" | "unchanged";
  /** the size-adjusted measures the verdict is computed from */
  measures: DriftMeasure[];
  improvements: number;
  erosions: number;
  events: string[];
};

export type DriftFile = {
  version: string;
  repo: string;
  old_sha: string;
  new_sha: string;
  summary: {
    lines: DriftCount;
    modules: DriftCount;
    module_arrows: DriftCount;
    arrows_added: number;
    arrows_removed: number;
    arrows_changed_per_1k: number;
    cycles: DriftCount;
    modules_in_cycles: DriftCount;
    hotspots: DriftCount;
    oversized: DriftCount;
    rule_violations: DriftCount;
    rule_documented: [boolean, boolean] | null;
    baseline_violations: DriftCount | null;
  };
  verdicts: DimensionVerdict[];
  events: DriftEvent[];
  arrows: {
    src: string;
    dst: string;
    kind: "added" | "removed" | "grown" | "shrunk";
    classification: Classification;
    before: number;
    after: number;
    with_module_change: boolean;
  }[];
};
