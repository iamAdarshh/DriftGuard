/**
 * Module-map geometry. Positions come from the analyzer (deterministic layered
 * layout); the viewer only scales them so fixed-size, readable boxes never overlap.
 */

export const BOX_W = 192;
export const BOX_H = 56;
const GAP = 20;
const PAD = 24;
/** extra room left and right of the boxes for curved arrows */
const SIDE = 140;

export type Point = { x: number; y: number };
export type Placed = { id: string; x: number; y: number }; // top-left corner, px

const ROW_GAP = 72; // vertical room between rows for arrows
const ROW_MERGE = 200; // analyzer units: layers closer than this may share a row
const MAX_PER_ROW = 6; // same cap as the analyzer's layered layout
const TARGET_WIDTH = 1100; // px the analyzer's x range is mapped onto

/**
 * Turn the analyzer's positions into a compact grid of fixed-size boxes, keeping
 * their order. Nodes sorted by (y, x) fill rows; a node starts a new row when
 * the row is full or its layer is more than ROW_MERGE below the row's first.
 * Inside a row, boxes keep their left-to-right order and roughly their x, but
 * never overlap. Deterministic: the same positions always give the same boxes.
 */
export function placeBoxes(
  nodes: { id: string; position: Point }[],
  targetWidth = TARGET_WIDTH,
): {
  boxes: Placed[];
  width: number;
  height: number;
} {
  if (nodes.length === 0) return { boxes: [], width: 0, height: 0 };
  const sorted = [...nodes].sort(
    (a, b) =>
      a.position.y - b.position.y ||
      a.position.x - b.position.x ||
      a.id.localeCompare(b.id),
  );
  const rows: (typeof nodes)[] = [];
  for (const n of sorted) {
    const row = rows[rows.length - 1];
    if (
      row &&
      row.length < MAX_PER_ROW &&
      n.position.y - row[0].position.y <= ROW_MERGE
    )
      row.push(n);
    else rows.push([n]);
  }
  const minX = Math.min(...nodes.map((n) => n.position.x));
  const maxX = Math.max(...nodes.map((n) => n.position.x));
  const sx = maxX > minX ? targetWidth / (maxX - minX) : 1;
  const boxes: Placed[] = [];
  rows.forEach((row, r) => {
    let right = -Infinity;
    for (const n of [...row].sort(
      (a, b) => a.position.x - b.position.x || a.id.localeCompare(b.id),
    )) {
      const x = Math.max(Math.round((n.position.x - minX) * sx), right + GAP);
      boxes.push({
        id: n.id,
        x: x + PAD + SIDE,
        y: r * (BOX_H + ROW_GAP) + PAD,
      });
      right = x + BOX_W;
    }
  });
  return {
    boxes,
    width: Math.max(...boxes.map((b) => b.x)) + BOX_W + PAD + SIDE,
    height: Math.max(...boxes.map((b) => b.y)) + BOX_H + PAD,
  };
}

/** Where the line from a box centre towards (dx, dy) leaves the box (with a small margin). */
function exitPoint(b: Placed, dx: number, dy: number): Point {
  const cx = b.x + BOX_W / 2;
  const cy = b.y + BOX_H / 2;
  const hw = BOX_W / 2 + 3;
  const hh = BOX_H / 2 + 3;
  const t = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9));
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * Arrow from box `a` to box `b`. Neighbours get a straight line; `offset` shifts
 * it sideways so both directions of a mutual dependency stay visible. Boxes in
 * the same column with others between them get a curve out to `side` (-1 left,
 * 1 right: away from the middle of the map), so the arrow never runs through
 * the boxes in between. Upward curves swing wider than downward ones, so both
 * directions of a pair stay apart.
 */
export function arrowPath(
  a: Placed,
  b: Placed,
  offset = 0,
  side: -1 | 1 = 1,
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const f = (v: number) => v.toFixed(1);
  if (Math.abs(dx) < BOX_W && Math.abs(dy) > 2 * BOX_H + GAP) {
    const edge = side > 0 ? BOX_W + 3 : -3;
    const x1 = a.x + edge;
    const x2 = b.x + edge;
    const y1 = a.y + BOX_H / 2 + (dy > 0 ? 6 : -6);
    const y2 = b.y + BOX_H / 2 + (dy > 0 ? -6 : 6);
    const bulge =
      side * (Math.min(110, 28 + 0.08 * Math.abs(dy)) + (dy < 0 ? 22 : 0));
    return `M${f(x1)} ${f(y1)} C${f(x1 + bulge)} ${f(y1)} ${f(x2 + bulge)} ${f(y2)} ${f(x2)} ${f(y2)}`;
  }
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * offset;
  const ny = (dx / len) * offset;
  const p = exitPoint(a, dx, dy);
  const q = exitPoint(b, -dx, -dy);
  return `M${f(p.x + nx)} ${f(p.y + ny)} L${f(q.x + nx)} ${f(q.y + ny)}`;
}

/** Arrow stroke width: 1.25 px for the thinnest, up to 6 px for the strongest. */
export function strokeWidth(files: number, maxFiles: number): number {
  return Number(
    (1.25 + 4.75 * Math.sqrt(files / Math.max(maxFiles, 1))).toFixed(2),
  );
}

/**
 * Lowest file threshold that keeps at most `limit` arrows on the map (the rest
 * stay in the list), so big repos never become a hairball.
 */
export function defaultThreshold(files: number[], limit = 40): number {
  if (files.length <= limit) return 1;
  const sorted = [...files].sort((a, b) => b - a);
  return sorted[limit - 1] + (sorted[limit - 1] === sorted[limit] ? 1 : 0);
}

/** "server · exercises & assessment" -> ["server", "exercises & assessment"] */
export function splitGroupName(name: string): [string | null, string] {
  const i = name.indexOf(" · ");
  return i < 0 ? [null, name] : [name.slice(0, i), name.slice(i + 3)];
}
