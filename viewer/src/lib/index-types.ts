/** Shape of `/data/index.json`, built by `dev/results-plugin.ts` from `results/`. */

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
};

export type ResultsIndex = {
  /** absolute path of the results folder the dev server reads */
  results: string;
  snapshots: SnapshotSummary[];
};
