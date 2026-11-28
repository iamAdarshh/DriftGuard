// @vitest-environment node
import { describe, expect, it } from "vitest";
import sample from "../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import sampleReferences from "../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/references.json";
import type { Analysis, Finding, ReferenceTable } from "../types/analysis";
import { cycleEvidenceIndex, issueEdgeIds } from "./cycleHighlight";

const base = sample as unknown as Analysis;

function largeRegion() {
  // Every module can reach every other module: a 33-module SCC with 1,056
  // edges. The detector's cited example is only account -> messaging -> account.
  const modules = [
    "account",
    "messaging",
    ...Array.from({ length: 31 }, (_, i) => `other-${i + 1}`),
  ].map((name) => `module:${name}`);
  const template = base.edges.find((edge) => edge.level === "module")!;
  const edges = modules.flatMap((src) =>
    modules
      .filter((dst) => dst !== src)
      .map((dst) => ({ ...template, id: `${src}->${dst}`, src, dst })),
  );
  const witnessEdges = [
    "module:account->module:messaging",
    "module:messaging->module:account",
  ];
  const finding: Finding = {
    ...base.findings[0],
    nodes: [modules[0], ...modules.slice(1)],
    reference_ids: witnessEdges.map((id) => `ref:${id}`),
  };
  const analysis: Analysis = { ...base, edges, findings: [finding] };
  const references: ReferenceTable = {
    repo: analysis.meta.repo,
    sha: analysis.meta.sha,
    references: [],
    edge_references: Object.fromEntries(
      edges.map((edge) => [edge.id, [`ref:${edge.id}`]]),
    ),
  };
  return { analysis, finding, references, witnessEdges };
}

describe("cycle evidence edge selection, without React or Cytoscape", () => {
  it("compacts the reference table without losing witness hops or including other references", () => {
    const { analysis, finding, references, witnessEdges } = largeRegion();
    const compact = cycleEvidenceIndex(analysis, references);
    expect(Object.keys(compact.edge_references)).toEqual(witnessEdges);
    expect(compact.references).toEqual([]);
    expect(issueEdgeIds(analysis, finding, "module", compact)).toEqual(
      new Set(witnessEdges),
    );
  });
  it("highlights only the witnessed two-hop loop in a dense 33-module region", () => {
    const { analysis, finding, references, witnessEdges } = largeRegion();
    expect(finding.nodes).toHaveLength(33);
    expect(analysis.edges).toHaveLength(1056);
    expect(issueEdgeIds(analysis, finding, "module", references)).toEqual(
      new Set(witnessEdges),
    );
    // An extra chord and another valid cycle in the SCC are not this finding's witness.
    expect(
      issueEdgeIds(analysis, finding, "module", references).has(
        "module:account->module:other-1",
      ),
    ).toBe(false);
    expect(
      issueEdgeIds(
        { ...analysis, edges: [...analysis.edges].reverse() },
        finding,
        "module",
        references,
      ),
    ).toEqual(new Set(witnessEdges));
  });

  it("projects only witness references onto group arrows, never all member-to-member arrows", () => {
    const { analysis, finding, references, witnessEdges } = largeRegion();
    const template = base.edges.find((edge) => edge.level === "group")!;
    const groups = [
      {
        ...template,
        id: "group:core->group:communication",
        src: "group:core",
        dst: "group:communication",
      },
      {
        ...template,
        id: "group:communication->group:core",
        src: "group:communication",
        dst: "group:core",
      },
      {
        ...template,
        id: "group:core->group:other",
        src: "group:core",
        dst: "group:other",
      },
    ];
    const mapped = {
      ...references,
      edge_references: {
        ...references.edge_references,
        [groups[0].id]: [
          `ref:${witnessEdges[0]}`,
          "unrelated-use-in-the-same-group-arrow",
        ],
        [groups[1].id]: [`ref:${witnessEdges[1]}`],
        [groups[2].id]: ["ref:module:account->module:other-1"],
      },
    };
    expect(
      issueEdgeIds(
        { ...analysis, edges: [...analysis.edges, ...groups] },
        finding,
        "group",
        mapped,
      ),
    ).toEqual(new Set(groups.slice(0, 2).map((edge) => edge.id)));
  });

  it("does not guess a loop when witness IDs or the matching reference table are missing", () => {
    const { analysis, finding, references } = largeRegion();
    expect(issueEdgeIds(analysis, finding, "module")).toEqual(new Set());
    expect(
      issueEdgeIds(
        analysis,
        { ...finding, reference_ids: [] },
        "module",
        references,
      ),
    ).toEqual(new Set());
    expect(
      issueEdgeIds(analysis, finding, "module", {
        ...references,
        sha: "0".repeat(40),
      }),
    ).toEqual(new Set());
    expect(
      issueEdgeIds(analysis, finding, "module", {
        ...references,
        repo: "different-repo",
      }),
    ).toEqual(new Set());
    expect(issueEdgeIds(analysis, null, "module", references)).toEqual(
      new Set(),
    );
  });

  it("matches the actual parsed dependency-cycle fixture and its reference index", () => {
    const references = sampleReferences as unknown as ReferenceTable;
    expect(issueEdgeIds(base, base.findings[0], "group", references)).toEqual(
      new Set(
        base.edges
          .filter((edge) => edge.level === "group")
          .map((edge) => edge.id),
      ),
    );
  });
});
