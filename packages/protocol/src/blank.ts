import { getStroke } from "perfect-freehand";
import { BRUSH_SIZES, CANVAS } from "./constants";
import type { Stroke } from "./schemas";

/** Logical-pixel polygons used by the blank check and available to the canvas renderer. */
export function strokeOutline(stroke: Stroke): number[][] {
  return getStroke(
    stroke.points.map(([x, y, p]) => [x * CANVAS.width, y * CANVAS.height, p ?? 0.5]),
    {
      size: BRUSH_SIZES[stroke.size],
      thinning: 0.5,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: stroke.points.every((point) => point.length === 2),
      last: true,
    },
  );
}

interface Edge {
  x: number;
  y: number;
  slope: number;
  direction: number;
  limit: number;
  crossing: number;
}

/** Sweep the active edges so a long diagonal does not allocate a record for every row. */
function* scanlines(outline: number[][]): Generator<[number, Edge[]]> {
  const starts = new Map<number, Edge[]>();
  let begin = CANVAS.height * 2;
  let end = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const x = a[0]! * 2;
    const y = a[1]! * 2;
    const nextY = b[1]! * 2;
    if (y === nextY) continue;
    const first = Math.max(0, Math.ceil(Math.min(y, nextY) - 0.5));
    const limit = Math.min(CANVAS.height * 2, Math.ceil(Math.max(y, nextY) - 0.5));
    if (first >= limit) continue;
    const edges = starts.get(first) ?? [];
    if (!edges.length) starts.set(first, edges);
    edges.push({
      x,
      y,
      limit,
      crossing: 0,
      slope: (b[0]! * 2 - x) / (nextY - y),
      direction: Math.sign(nextY - y),
    });
    begin = Math.min(begin, first);
    end = Math.max(end, limit);
  }

  let active: Edge[] = [];
  for (let row = begin; row < end; row++) {
    active = active.filter((edge) => edge.limit > row);
    const added = starts.get(row);
    if (added) active.push(...added);
    if (!active.length) continue;
    for (const edge of active) edge.crossing = edge.x + (row + 0.5 - edge.y) * edge.slope;
    active.sort((a, b) => a.crossing - b.crossing);
    yield [row, active];
  }
}

/** Confirm a pixel at the head of a longer pen stroke before rasterizing the polygon. */
function inkAtHead(outline: number[][], stroke: Stroke, erased: Map<number, Uint8Array>): boolean {
  const first = stroke.points[0];
  if (!first) return false;
  const x = Math.floor(first[0] * CANVAS.width);
  const y = Math.floor(first[1] * CANVAS.height);
  if (x < 0 || x >= CANVAS.width || y < 0 || y >= CANVAS.height || erased.get(y)?.[x]) return false;
  let topLeft = 0;
  let topRight = 0;
  let bottomLeft = 0;
  let bottomRight = 0;
  const top = y + 0.25;
  const bottom = y + 0.75;
  const left = x + 0.25;
  const right = x + 0.75;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const ay = a[1]!;
    const by = b[1]!;
    if (ay === by) continue;
    const direction = by > ay ? 1 : -1;
    const slope = (b[0]! - a[0]!) / (by - ay);
    if (ay <= top !== by <= top) {
      const edge = a[0]! + (top - ay) * slope;
      if (edge > left) topLeft += direction;
      if (edge > right) topRight += direction;
    }
    if (ay <= bottom !== by <= bottom) {
      const edge = a[0]! + (bottom - ay) * slope;
      if (edge > left) bottomLeft += direction;
      if (edge > right) bottomRight += direction;
    }
  }
  return (
    Number(topLeft !== 0) + Number(topRight !== 0) + Number(bottomLeft !== 0) + Number(bottomRight !== 0) >= 2
  );
}

function lastPenClearlyVisible(strokes: readonly Stroke[], lastPen: number): boolean {
  const pen = strokes[lastPen]!;
  const head = pen.points[0];
  if (!head || pen.points.length < 32) return false;
  const x = head[0] * CANVAS.width;
  const y = head[1] * CANVAS.height;
  for (let i = lastPen + 1; i < strokes.length; i++) {
    const erase = strokes[i]!;
    if (erase.tool !== "eraser" || !erase.points.length) continue;
    // The renderer interpolates within the input bounds. This generous margin
    // covers the largest brush outline, end caps and single-point adjustment.
    const radius = BRUSH_SIZES[erase.size]! * 3 + 4;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const point of erase.points) {
      const px = point[0] * CANVAS.width;
      const py = point[1] * CANVAS.height;
      left = Math.min(left, px);
      top = Math.min(top, py);
      right = Math.max(right, px);
      bottom = Math.max(bottom, py);
    }
    if (x >= left - radius && x <= right + radius && y >= top - radius && y <= bottom + radius) return false;
  }
  return inkAtHead(strokeOutline(pen), pen, new Map());
}

/** Screen for ≥50% ink coverage in any logical pixel after applying all erasers. */
export function hasVisibleMark(strokes: readonly Stroke[]): boolean {
  const lastPen = strokes.findLastIndex((stroke) => stroke.tool === "pen" && stroke.points.length > 0);
  if (lastPen < 0) return false;
  if (lastPenClearlyVisible(strokes, lastPen)) return true;
  // Traverse backwards. A later eraser blocks earlier ink, and later ink is already
  // counted. Sparse rows bound memory while small marks touch only a few pixels.
  const erased = new Map<number, Uint8Array>();
  const ink = new Map<number, Uint8Array>();
  for (let i = strokes.length - 1; i >= 0; i--) {
    const stroke = strokes[i]!;
    const erase = stroke.tool === "eraser";
    const outline = strokeOutline(stroke);
    if (!erase && stroke.points.length >= 32 && inkAtHead(outline, stroke, erased)) return true;
    for (const [row, edges] of scanlines(outline)) {
      let winding = 0;
      let start = 0;
      const pixelY = row >> 1;
      const target = erase ? erased : ink;
      let mask = target.get(pixelY);
      if (!mask) {
        mask = new Uint8Array(CANVAS.width);
        target.set(pixelY, mask);
      }
      const blocked = erase ? undefined : erased.get(pixelY);
      const bitOffset = (row & 1) * 2;
      for (const edge of edges) {
        if (!winding) start = edge.crossing;
        winding += edge.direction;
        if (winding) continue;
        const left = Math.max(0, Math.ceil(start - 0.5));
        const right = Math.min(CANVAS.width * 2, Math.ceil(edge.crossing - 0.5));
        for (let x = left; x < right; x++) {
          const pixelX = x >> 1;
          const bit = 1 << (bitOffset + (x & 1));
          if ((blocked?.[pixelX] ?? 0) & bit) continue;
          const covered = mask[pixelX]! | bit;
          mask[pixelX] = covered;
          if (!erase && covered & (covered - 1)) return true;
        }
      }
    }
  }
  return false;
}
