// Shape of public/data/repos.json, written by scripts/make_data.py from the analyzer's results/.

export type Dimension = "structure" | "change_risk";
export type VerdictWord = "better" | "worse" | "unchanged" | "mixed";
export type EventClass = "erosion" | "improvement" | "neutral";

export interface Module {
  id: string;
  name: string;
  lines: number;
  files: number;
  commits: number;
}

export interface Group {
  id: string;
  full: string;
  name: string;
  lane: string | null;
  code: string;
  tint: string;
  lines: number;
  files: number;
  commits: number;
  authors: number;
  maxBranches: number;
  coverage: number | null;
  modules: Module[];
}

export interface Fact {
  name: string;
  value: number;
  unit: string;
  percentile: number | null;
}
export interface Snippet {
  file: string;
  start: number;
  end: number;
  lines: string[];
}
export interface Commit {
  sha: string;
  subject: string;
  date: string;
}

export interface TopFinding {
  rank: number;
  id: string;
  type: "hotspot" | "oversized_component" | "dependency_cycle" | "project_rule";
  title: string;
  label: string;
  dimension: Dimension;
  group: string | null;
  modules: string[];
  groups: string[];
  node: string | null;
  path: string | null;
  facts: Fact[];
  tactics: string[];
  firstInspection: string | null;
  activity: number | null;
  exposure: number | null;
  evidence: Snippet[];
  evidenceCount: number;
  commits: Commit[];
  cycleSize: number | null;
  judgement: Judgement | null;
}

/** LLM output for one Top-5 finding (schema.Judgement). Never a measurement; always labelled with its model. */
export interface Judgement {
  task: string;
  interpretation: string;
  firstInspection: string;
  uncertainty: string;
  tactic: string;
  effort: "small" | "medium" | "large" | null;
  effortReason: string | null;
  spans: { file: string; start: number; end: number }[];
  model: string;
}

export interface LedgerEntry {
  purpose: string;
  findingId: string | null;
  model: string;
  in: number;
  out: number;
  cost: number | null;
  currency?: "EUR" | "USD";
  cached: boolean;
}

export interface DriftEvent {
  id: string;
  kind: string;
  cls: EventClass;
  dim: Dimension;
  before: number | null;
  after: number | null;
  newCode: boolean;
  name: string;
  size: number;
  groups: string[];
  /** True when `groups` is where the class was at the baseline: it no longer exists today. */
  past?: boolean;
}

export interface Measure {
  name: string;
  unit: string;
  before: number;
  after: number;
  trend: string;
}
export interface DimVerdict {
  dimension: Dimension;
  verdict: VerdictWord;
  improvements: number;
  erosions: number;
  measures: Measure[];
}

export interface Drift {
  /** The analyzer's verdict band (drift/compute.py BAND): a rate must move more than this share to count. */
  band: number;
  verdicts: DimVerdict[];
  counts: Partial<Record<EventClass, number>>;
  erosions: DriftEvent[];
  improvements: DriftEvent[];
  neutral: DriftEvent[];
  groupArrows: [string, string, number, number, number][];
  groupCounts: Record<string, Record<EventClass, number>>;
}

export interface Hotspot {
  id: string;
  name: string;
  path: string | null;
  lang: string;
  group: string | null;
  commits: number;
  branches: number;
  churn: number;
  act: number;
  exp: number;
  score: number;
  rank: number | null;
}

export interface ScatterLang {
  pts: [number, number, number][];
  files: number;
  cut: { commits: number | null; branches: number | null; count: number };
}

export type Role = "delivery" | "robustness" | "evaluation";

export interface Repo {
  id: string;
  /** Set by the viewer when opening an isolated customized run. */
  runId?: string;
  name: string;
  /** From corpus/corpus.yaml; null when the repo is not in the corpus. */
  role: Role | null;
  /** corpus.yaml `cutoff` (YYYY-MM-DD): drift is reported since this day; pre_ai is the last commit before it. */
  cutoff: string | null;
  modules: number;
  url: string;
  sha: string;
  preSha: string | null;
  committed: string;
  preCommitted: string | null;
  languages: { language: string; files: number; lines: number }[];
  coverage: { language: string; ratio: number; target: number }[];
  history: { commits: number; excluded_bot: number; excluded_bulk: number; since: string };
  seconds: number;
  stability: { runs: number; identical: number; top5: boolean } | null;
  groups: Group[];
  groupEdges: [string, string, number, number][];
  moduleEdges: [string, string, number][];
  pre: {
    groups: { id: string; lines: number; files: number; commits: number }[];
    groupEdges: [string, string, number, number][];
    lines: number;
  } | null;
  hotspots: Hotspot[];
  scatter: Record<string, ScatterLang>;
  findingCounts: Record<string, number>;
  findingTotal: number;
  top: TopFinding[];
  /** Every other finding, numbered on from 6 in the analyzer's card order. No code excerpts, commits or judgement. */
  rest: TopFinding[];
  drift: Drift | null;
  summary: { text: string; findingIds: string[]; model: string } | null;
  ledger: LedgerEntry[];
}
