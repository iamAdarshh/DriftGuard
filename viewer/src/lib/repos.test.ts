import { describe, expect, it } from "vitest";
import type { SnapshotSummary } from "./index-types";
import { languageLabel, summariseRepos } from "./repos";

const s = (
  repo: string,
  snapshot: string,
  committed: string,
  sha = "a".repeat(40),
): SnapshotSummary => ({
  repo,
  sha,
  snapshot,
  committed_at: committed,
  url: "",
  coverage: [],
  groups: [],
  modules: 0,
  edges: 0,
  findings: 0,
  matches: [],
  drifts: [],
  verdicts: null,
  stability: null,
  role: null,
  languages: [
    { language: "typescript", files: 1, lines: 10 },
    { language: "java", files: 1, lines: 20 },
  ],
});

describe("summariseRepos", () => {
  it("prefers head over a more recent other snapshot and sorts repos by name", () => {
    const repos = summariseRepos([
      s("n8n", "head", "2026-01-01"),
      s("artemis", "pre_ai", "2027-01-01"),
      s("artemis", "head", "2026-11-27"),
    ]);
    expect(repos.map((r) => r.name)).toEqual(["Artemis", "n8n"]);
    expect(repos[0].current.snapshot).toBe("head");
    expect(repos[0].hasPreAi).toBe(true);
    expect(repos[1].hasPreAi).toBe(false);
  });

  it("falls back to the most recently committed snapshot without head", () => {
    const [r] = summariseRepos([
      s("x", "a", "2025-01-01", "1".repeat(40)),
      s("x", "b", "2026-01-01", "2".repeat(40)),
    ]);
    expect(r.current.snapshot).toBe("b");
    expect(r.name).toBe("x");
  });
});

describe("languageLabel", () => {
  it("lists the largest language first", () =>
    expect(languageLabel(s("r", "head", ""))).toBe("Java + TypeScript"));
});
