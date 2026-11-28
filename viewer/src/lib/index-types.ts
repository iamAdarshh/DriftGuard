/** Shape of `/data/index.json`, built by `dev/results-plugin.ts` from `results/`. */

/** Drift verdict of one dimension since the older snapshot (analyzer drift stage). */
export type SnapshotVerdict = {
  dimension: "structure" | "change_risk";
  verdict: "better" | "worse" | "mixed" | "unchanged";
};

export const DIMENSION_NAMES = {
  structure: "Structure",
  change_risk: "Change risk",
} as const;

export type SnapshotSummary = {
  repo: string;
  sha: string;
  /** "head" or "pre_ai" (corpus snapshot name) */
  snapshot: string;
  committed_at: string;
  url: string;
  languages: { language: string; files: number; lines: number }[];
  coverage: { language: string; ratio: number | null; target: number }[];
  /** sorted by lines, largest first */
  groups: { id: string; name: string; lines: number }[];
  modules: number;
  edges: number;
  findings: number;
  /** older snapshots (SHAs) with a match file mapping their nodes onto this one */
  matches: string[];
  /** older snapshots with an analyzer drift file (`drift-<sha>.json`) */
  drifts: string[];
  /** verdicts from the drift file since pre_ai, when there is one */
  verdicts: SnapshotVerdict[] | null;
  /** repeated empty-cache runs (one with a single worker), from stability.json */
  stability: {
    runs: number;
    /** runs with output byte-identical to the first */
    identical: number;
    ratio: number;
    top5Identical: boolean;
  } | null;
  /** corpus role; null for repos not in corpus.yaml (fixtures, local runs) */
  role: "delivery" | "robustness" | "evaluation" | null;
};

export type ResultsIndex = {
  /** absolute path of the results folder the dev server reads */
  results: string;
  snapshots: SnapshotSummary[];
};
