import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import sample from "../../tests/data/sample-results/dependency-cycle/b336659ef71af35cf92b46e12420972bc87b35c7/analysis.json";
import type { Analysis } from "../types/analysis";
import { ModuleMap } from "./ModuleMap";

const analysis = sample as unknown as Analysis;
const groups = analysis.nodes.filter((n) => n.level === "group");
const edges = analysis.edges
  .filter((e) => e.level === "group")
  .map((e, i) => ({ ...e, source_files: [1, 10, 100][i] }));
const props = {
  groups,
  edges,
  threshold: 1,
  selected: null,
  onSelect: () => {},
  label: "Cycle map",
};

it("combines weighted clustering with orange issue edges without moving nodes or changing widths", () => {
  const { container, rerender } = render(<ModuleMap {...props} />);
  const paths = () => [
    ...container.querySelectorAll<SVGPathElement>("path[data-edge-id]"),
  ];
  const widths = paths().map((p) => p.getAttribute("stroke-width"));
  const positions = () =>
    [...container.querySelectorAll("rect")].map((r) => [
      r.getAttribute("x"),
      r.getAttribute("y"),
    ]);
  const before = positions();
  expect(new Set(widths).size).toBe(3);
  rerender(<ModuleMap {...props} issueEdges={new Set([edges[0].id])} />);
  expect(positions()).toEqual(before);
  expect(paths().map((p) => p.getAttribute("stroke-width"))).toEqual(widths);
  expect(paths()[0].style.stroke).toBe("var(--color-erosion)");
  expect(paths()[0]).toHaveAttribute("stroke-dasharray", "6 4");
  expect(paths()[1].style.stroke).toContain("color-mix");
  rerender(<ModuleMap {...props} />);
  expect(paths()[0].style.stroke).toContain("color-mix");
  expect(paths()[0]).not.toHaveAttribute("stroke-dasharray");
});

it("keeps issue evidence below the threshold visible without rescaling other edges", () => {
  const { container, rerender } = render(<ModuleMap {...props} />);
  const strongWidth = container
    .querySelector(`[data-edge-id="${edges[2].id}"]`)
    ?.getAttribute("stroke-width");
  rerender(
    <ModuleMap
      {...props}
      threshold={100}
      issueEdges={new Set([edges[0].id])}
    />,
  );
  expect(container.querySelectorAll("path[data-edge-id]")).toHaveLength(2);
  expect(
    container.querySelector(`[data-edge-id="${edges[0].id}"]`),
  ).toHaveAttribute("data-issue", "true");
  expect(
    container.querySelector(`[data-edge-id="${edges[2].id}"]`),
  ).toHaveAttribute("stroke-width", strongWidth);
});
