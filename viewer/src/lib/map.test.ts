import { describe, expect, it } from "vitest";
import { arrowPath, BOX_H, BOX_W, defaultThreshold, placeBoxes, splitGroupName } from "./map";

const node = (id: string, x: number, y: number) => ({ id, position: { x, y } });

// Keycloak-like positions: two boxes 60 units apart on one layer, others far away.
const NODES = [node("a", 720, 60), node("b", 780, 180), node("c", 5880, 60), node("d", 240, 3780), node("e", 1320, 3780)];

describe("placeBoxes", () => {
  const { boxes, width, height } = placeBoxes(NODES);

  it("never lets two boxes overlap", () => {
    for (const p of boxes)
      for (const q of boxes)
        if (p !== q) expect(Math.abs(p.x - q.x) >= BOX_W || Math.abs(p.y - q.y) >= BOX_H).toBe(true);
  });

  it("keeps the analyzer's order within a row and between rows", () => {
    const at = Object.fromEntries(boxes.map((b) => [b.id, b]));
    expect(at.a.y).toBe(at.b.y); // nearby layers share a row
    expect(at.a.x).toBeLessThan(at.b.x);
    expect(at.b.x).toBeLessThan(at.c.x);
    expect(at.d.y).toBeGreaterThan(at.a.y);
    expect(at.d.x).toBeLessThan(at.e.x);
  });

  it("stays readable instead of exploding in width", () => expect(width).toBeLessThan(1700));

  it("is deterministic and independent of input order", () => {
    expect(placeBoxes([...NODES].reverse())).toEqual({ boxes: expect.arrayContaining(boxes), width, height });
  });

  it("caps a row at six boxes", () => {
    const many = Array.from({ length: 8 }, (_, i) => node(`n${i}`, i * 100, 60));
    const rows = new Set(placeBoxes(many).boxes.map((b) => b.y));
    expect(rows.size).toBe(2);
  });

  it("handles an empty map", () => expect(placeBoxes([])).toEqual({ boxes: [], width: 0, height: 0 }));
});

describe("arrowPath", () => {
  const top = { id: "t", x: 100, y: 0 };
  it("draws neighbours straight", () => expect(arrowPath(top, { id: "n", x: 100, y: 120 })).toMatch(/^M[\d. ]+L/));
  it("curves around boxes in between, away from the centre", () => {
    const far = { id: "f", x: 100, y: 500 };
    expect(arrowPath(top, far, 0, -1)).toMatch(/^M[\d. ]+C/);
    expect(arrowPath(top, far, 0, -1)).toMatch(/^M97\.0 /); // leaves the left side
    expect(arrowPath(top, far, 0, 1)).toMatch(new RegExp(`^M${100 + BOX_W + 3}\\.0 `));
  });
});

describe("defaultThreshold", () => {
  it("shows everything when there are few arrows", () => expect(defaultThreshold([1, 2, 3])).toBe(1));
  it("keeps at most the limit", () => {
    const files = Array.from({ length: 100 }, (_, i) => i + 1);
    const t = defaultThreshold(files, 40);
    expect(files.filter((f) => f >= t)).toHaveLength(40);
  });
  it("never exceeds the limit on ties", () => {
    const t = defaultThreshold([5, 5, 5, 5, 1], 2);
    expect([5, 5, 5, 5, 1].filter((f) => f >= t).length).toBeLessThanOrEqual(2);
  });
});

describe("splitGroupName", () => {
  it("splits the side prefix", () => expect(splitGroupName("server · exam")).toEqual(["server", "exam"]));
  it("keeps plain names", () => expect(splitGroupName("services")).toEqual([null, "services"]));
});
