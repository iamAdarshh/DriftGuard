import { expect, it } from "vitest";
import { NODE_GAP, separateBoxes, type Box } from "./layout";

const overlapping = (a: Box, b: Box) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + NODE_GAP.x - 0.001 &&
  Math.abs(a.y - b.y) < (a.h + b.h) / 2 + NODE_GAP.y - 0.001;

it("separates a dense cluster so no two nodes overlap, deterministically", () => {
  const make = () => Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, x: (i % 5) * 20, y: Math.floor(i / 5) * 10, w: 180, h: 56 }));
  const boxes = separateBoxes(make());
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) expect(overlapping(boxes[i], boxes[j])).toBe(false);
  expect(separateBoxes(make())).toEqual(boxes);
});

it("leaves well-spaced nodes untouched", () => {
  const boxes = [{ id: "a", x: 0, y: 0, w: 180, h: 56 }, { id: "b", x: 400, y: 0, w: 180, h: 56 }];
  expect(separateBoxes(boxes.map((box) => ({ ...box })))).toEqual(boxes);
});
