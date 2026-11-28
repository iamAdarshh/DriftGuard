import assert from "node:assert/strict";
import test from "node:test";
import cytoscape from "cytoscape";
import { connectionStrength, highlightConnections } from "../src/modules/overview/components/graphConnections.ts";

test("weights form a continuous scale, retain smaller differences, and handle equal weights", () => {
  const weights = [1, 2, 10, 10000];
  const strengths = weights.map((weight) => connectionStrength(weight, weights));
  assert.equal(strengths[0], 0);
  assert.equal(strengths[3], 1);
  assert.ok(strengths[0] < strengths[1] && strengths[1] < strengths[2] && strengths[2] < strengths[3]);
  assert.ok(strengths[2] > 0.1, "large outliers must not flatten smaller differences");
  assert.equal(connectionStrength(4, [4, 4]), 1);
  assert.equal(connectionStrength(0, []), 0);
});

function graph() {
  // incoming -> A -> B -> C. Selecting A must highlight A -> B only.
  return cytoscape({
    headless: true,
    elements: [
      ...["incoming", "a", "b", "c"].map((id) => ({ data: { id } })),
      { data: { id: "incoming-a", source: "incoming", target: "a" } },
      { data: { id: "a-b", source: "a", target: "b" } },
      { data: { id: "b-c", source: "b", target: "c" } },
    ],
  });
}

test("node selection highlights one outgoing hop and dims incoming and further edges", () => {
  const cy = graph();
  try {
    assert.equal(highlightConnections(cy, "a"), 1);
    assert.ok(cy.$id("a-b").hasClass("connection-focused"));
    assert.ok(cy.$id("b").hasClass("connection-focused"));
    assert.ok(cy.$id("incoming-a").hasClass("connection-dimmed"));
    assert.ok(cy.$id("b-c").hasClass("connection-dimmed"));
    assert.equal(highlightConnections(cy, "c"), 0);
    assert.ok(cy.$id("c").hasClass("connection-selected"));
    assert.equal(cy.edges(".connection-focused").length, 0);
  } finally { cy.destroy(); }
});

test("edge selection follows its target; clearing or a stale URL restores visibility", () => {
  const cy = graph();
  try {
    assert.equal(highlightConnections(cy, "a-b"), 1);
    assert.ok(cy.$id("a-b").hasClass("connection-selected"));
    assert.ok(cy.$id("b-c").hasClass("connection-focused"));
    assert.ok(cy.$id("incoming-a").hasClass("connection-dimmed"));
    for (const id of [null, "missing"]) {
      highlightConnections(cy, id);
      assert.equal(cy.$(".connection-focused, .connection-dimmed, .connection-selected").length, 0);
    }
  } finally { cy.destroy(); }
});
