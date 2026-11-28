import { describe, expect, it } from "vitest";
import sample from "../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import type { Analysis } from "../types/analysis";
import {
  coupledLayout,
  couplingStrength,
  edgeAppearance,
  findingEdgeIds,
} from "./coupling";
import { BOX_H, BOX_W } from "./map";

const analysis = sample as unknown as Analysis;
const groups = analysis.nodes.filter((n) => n.level === "group");
const edges = analysis.edges.filter((e) => e.level === "group");

describe("coupling and issue encodings", () => {
  it("keeps intermediate weights visible despite a large outlier", () => {
    const weights = [1, 2, 10, 10000];
    const strengths = weights.map((w) => couplingStrength(w, weights));
    expect(strengths[0]).toBe(0);
    expect(strengths[3]).toBe(1);
    expect(strengths[1]).toBeGreaterThan(strengths[0]);
    expect(strengths[2]).toBeGreaterThan(0.1);
    expect(strengths[2]).toBeLessThan(strengths[3]);
    expect(couplingStrength(4, [4, 4])).toBe(1);
    expect(couplingStrength(0, [])).toBe(0);
  });

  it("issue highlighting changes hue without changing coupling width", () => {
    for (const strength of [0, 0.25, 0.5, 1]) {
      const normal = edgeAppearance(strength, false);
      const issue = edgeAppearance(strength, true);
      expect(issue.width).toBe(normal.width);
      expect(issue.color).toBe("var(--color-erosion)");
      expect(normal.color).toContain("color-mix");
    }
    expect(edgeAppearance(0, true).width).toBeLessThan(
      edgeAppearance(1, true).width,
    );
  });

  it("projects cycle edges onto groups, excluding unrelated incoming arrows", () => {
    const unrelated = { ...edges[0], id: "unrelated", src: "group:outside" };
    const changed = { ...analysis, edges: [...analysis.edges, unrelated] };
    expect(findingEdgeIds(changed, analysis.findings[0], "group")).toEqual(
      new Set(edges.map((e) => e.id)),
    );
    expect(findingEdgeIds(changed, null, "group").size).toBe(0);
    // A hotspot is a history hypothesis, not evidence against every dependency.
    expect(
      findingEdgeIds(
        changed,
        { ...analysis.findings[0], type: "hotspot" },
        "group",
      ).size,
    ).toBe(0);
  });
});

describe("fCoSE integration", () => {
  it("places the stronger of two otherwise equivalent connections closer", () => {
    const links = [
      {
        ...edges[0],
        id: "strong",
        src: groups[0].id,
        dst: groups[1].id,
        source_files: 100,
      },
      {
        ...edges[1],
        id: "weak",
        src: groups[0].id,
        dst: groups[2].id,
        source_files: 1,
      },
    ];
    const boxes = new Map(
      coupledLayout(groups, links).boxes.map((p) => [p.id, p]),
    );
    const center = boxes.get(groups[0].id)!;
    const strong = boxes.get(groups[1].id)!;
    const weak = boxes.get(groups[2].id)!;
    expect(Math.hypot(strong.x - center.x, strong.y - center.y)).toBeLessThan(
      Math.hypot(weak.x - center.x, weak.y - center.y),
    );
  });

  it("uses both directions when positioning reciprocal dependencies", () => {
    const links = [
      {
        ...edges[0],
        id: "forward",
        src: groups[0].id,
        dst: groups[1].id,
        source_files: 40,
      },
      {
        ...edges[0],
        id: "back",
        src: groups[1].id,
        dst: groups[0].id,
        source_files: 60,
      },
      {
        ...edges[1],
        id: "one-way",
        src: groups[0].id,
        dst: groups[2].id,
        source_files: 80,
      },
    ];
    const boxes = new Map(
      coupledLayout(groups, links).boxes.map((p) => [p.id, p]),
    );
    const center = boxes.get(groups[0].id)!;
    const mutual = boxes.get(groups[1].id)!;
    const oneWay = boxes.get(groups[2].id)!;
    expect(Math.hypot(mutual.x - center.x, mutual.y - center.y)).toBeLessThan(
      Math.hypot(oneWay.x - center.x, oneWay.y - center.y),
    );
  });

  it("returns finite, reproducible positions independent of input order", () => {
    const first = coupledLayout(groups, edges);
    expect(coupledLayout([...groups].reverse(), [...edges].reverse())).toEqual(
      first,
    );
    expect(coupledLayout(groups, edges)).toEqual(first);
    expect(first.boxes).toHaveLength(groups.length);
    for (const p of first.boxes) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      for (const q of first.boxes) {
        if (p.id !== q.id)
          expect(
            Math.abs(p.x - q.x) >= BOX_W || Math.abs(p.y - q.y) >= BOX_H,
          ).toBe(true);
      }
    }
  });

  it("handles empty graphs and disconnected nodes", () => {
    expect(coupledLayout([], []).boxes).toEqual([]);
    expect(coupledLayout(groups.slice(0, 1), []).boxes).toHaveLength(1);
    expect(coupledLayout(groups, []).boxes).toHaveLength(groups.length);
  });
});
