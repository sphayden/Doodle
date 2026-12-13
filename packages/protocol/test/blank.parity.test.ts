import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BRUSH_SIZES, CANVAS, hasVisibleMark, strokeOutline } from "../src/index";
import type { Point, Stroke } from "../src/index";

function stroke(points: Point[], size = 0, tool: Stroke["tool"] = "pen"): Stroke {
  return { id: "stroke", points, size, tool, color: "ink" };
}

/** Independent forward raster with nonzero winding fill and destination-out erasure. */
function raster(strokes: Stroke[]): boolean {
  const samples = new Set<number>();
  const width = CANVAS.width * 2;
  for (const s of strokes) {
    const outline = strokeOutline(s);
    const ys = outline.map((point) => point[1]! * 2);
    const ymin = Math.max(0, Math.floor(Math.min(...ys)));
    const ymax = Math.min(CANVAS.height * 2, Math.ceil(Math.max(...ys)));
    for (let row = ymin; row < ymax; row++) {
      const y = (row + 0.5) / 2;
      const edges: [number, number][] = [];
      for (let i = 0; i < outline.length; i++) {
        const [ax, ay] = outline[i]! as [number, number];
        const [bx, by] = outline[(i + 1) % outline.length]! as [number, number];
        if ((ay <= y && by > y) || (ay > y && by <= y)) {
          edges.push([ax + ((y - ay) * (bx - ax)) / (by - ay), by > ay ? 1 : -1]);
        }
      }
      edges.sort((a, b) => a[0] - b[0]);
      let winding = 0;
      let edge = 0;
      const xmin = Math.max(0, Math.floor((edges[0]?.[0] ?? 0) * 2));
      const xmax = Math.min(width, Math.ceil((edges.at(-1)?.[0] ?? 0) * 2));
      for (let x = xmin; x < xmax; x++) {
        while (edge < edges.length && edges[edge]![0] <= (x + 0.5) / 2) winding += edges[edge++]![1];
        if (!winding) continue;
        const id = row * width + x;
        if (s.tool === "pen") samples.add(id);
        else samples.delete(id);
      }
    }
  }
  const pixels = new Set<number>();
  for (const id of samples) {
    const row = Math.floor(id / width);
    const pixel = (row >> 1) * CANVAS.width + ((id % width) >> 1);
    if (pixels.has(pixel)) return true;
    pixels.add(pixel);
  }
  return false;
}

/** 120×90 capsule approximation with generous pen and conservative eraser radii. */
function grid(strokes: Stroke[]): boolean {
  const cells = new Set<number>();
  for (const stroke of strokes) {
    const radius = BRUSH_SIZES[stroke.size]! * (stroke.tool === "pen" ? 0.75 : 0.25);
    for (let i = 0; i < stroke.points.length; i++) {
      const [x, y] = stroke.points[i]!;
      const [previousX, previousY] = stroke.points[Math.max(0, i - 1)]!;
      const ax = previousX * CANVAS.width;
      const ay = previousY * CANVAS.height;
      const dx = x * CANVAS.width - ax;
      const dy = y * CANVAS.height - ay;
      const right = Math.min(119, Math.floor((Math.max(ax, ax + dx) + radius) / 10));
      const bottom = Math.min(89, Math.floor((Math.max(ay, ay + dy) + radius) / 10));
      const distance = (px: number, py: number) => {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(px - ax - dx * t, py - ay - dy * t);
      };
      for (let row = Math.max(0, Math.floor((Math.min(ay, ay + dy) - radius) / 10)); row <= bottom; row++) {
        for (let col = Math.max(0, Math.floor((Math.min(ax, ax + dx) - radius) / 10)); col <= right; col++) {
          const id = row * 120 + col;
          if (stroke.tool === "pen") {
            if (distance(col * 10 + 5, row * 10 + 5) <= radius + Math.SQRT2 * 5) cells.add(id);
          } else if (
            [0, 10].every((oy) => [0, 10].every((ox) => distance(col * 10 + ox, row * 10 + oy) <= radius))
          ) {
            cells.delete(id);
          }
        }
      }
    }
  }
  return !!cells.size;
}

const fixtures: [string, Stroke[], boolean][] = [
  ["empty", [], false],
  ["dot", [stroke([[0.5, 0.5]])], true],
  [
    "thin line crossing cell boundaries",
    [
      stroke([
        [0.49, 0.5, 0],
        [0.51, 0.5, 0],
      ]),
    ],
    true,
  ],
  ["outside", [stroke([[-0.02, 0.02]])], false],
  ["edge clipped", [stroke([[0, 0, 1]])], true],
  ["eraser only", [stroke([[0.5, 0.5]], 2, "eraser")], false],
  [
    "partial erase",
    [
      stroke([
        [0.49, 0.5],
        [0.51, 0.5],
      ]),
      stroke([[0.49, 0.5]], 0, "eraser"),
    ],
    true,
  ],
  ["full erase", [stroke([[0.5, 0.5]]), stroke([[0.5, 0.5]], 2, "eraser")], false],
];

it.each(fixtures)("screens a %s", (_label, strokes, visible) => {
  expect(raster(strokes)).toBe(visible);
  expect(hasVisibleMark(strokes)).toBe(visible);
});

it("compares the canvas grid and outline candidates on 10,000 seeded drawings", () => {
  let state = 41267;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const corpus: Stroke[][] = fixtures.map(([, strokes]) => strokes);
  for (let i = 0; i < 10_000; i++) {
    const x = i % 13 === 0 ? -0.001 : random();
    const y = i % 17 === 0 ? Math.floor(random() * 90) / 90 : random();
    const pressure = i % 2;
    const points: Point[] = [[x, y, pressure]];
    if (i % 4) {
      for (let n = 0; n < 4; n++)
        points.push([x + (random() - 0.5) / 80, y + (random() - 0.5) / 80, random()]);
    }
    const drawing = [stroke(points, i % 3), stroke(i % 7 ? points : [[x, y]], (i + 1) % 3, "eraser")];
    if (i % 5 === 0) drawing.pop(); // Undo.
    if (i % 29 === 0) drawing.length = 0; // Clear.
    if (i % 31 === 0) drawing.push(stroke([[x + 0.012, y, 1]]));
    corpus.push(drawing);
  }
  const counters = {
    grid: { falseBlanks: 0, falseVisibles: 0 },
    outline: { falseBlanks: 0, falseVisibles: 0 },
  };
  for (const drawing of corpus) {
    const visible = raster(drawing);
    for (const [name, candidate] of [
      ["grid", grid],
      ["outline", hasVisibleMark],
    ] as const) {
      const predicted = candidate(drawing);
      if (visible && !predicted) counters[name].falseBlanks++;
      if (!visible && predicted) counters[name].falseVisibles++;
    }
  }
  const durations: number[] = [];
  const maximal = Array.from({ length: 6 }, (_, i) =>
    stroke(Array.from({ length: 2000 }, (_, n) => [0.2 + 0.0001 * n, 0.2 + 0.1 * i + (n % 7) / 1000])),
  );
  // Warm up, then sample a maximal drawing with a terminal pen and with a terminal eraser.
  for (let i = 0; i < 350; i++) {
    const last = maximal.at(-1)!;
    last.tool = i % 2 ? "pen" : "eraser";
    const start = process.cpuUsage();
    hasVisibleMark(maximal);
    const { user, system } = process.cpuUsage(start);
    if (i >= 50) durations.push((user + system) / 1000);
  }
  durations.sort((a, b) => a - b);
  const report = {
    generated: 10_000,
    fixtures: fixtures.length,
    raster: "2x2 logical pixel samples; nonzero fill; 50% threshold",
    ...counters,
    maximalDrawingPoints: 12_000,
    outlineP99Ms: durations[Math.ceil(durations.length * 0.99) - 1],
    perfectFreehandModuleGzipBytes: gzipSync(readFileSync(new URL(import.meta.resolve("perfect-freehand"))))
      .length,
  };
  const results = new URL("../../../test-results/", import.meta.url);
  mkdirSync(results, { recursive: true });
  writeFileSync(new URL("blank-parity.json", results), JSON.stringify(report, null, 2) + "\n");
  expect(counters.outline).toEqual({ falseBlanks: 0, falseVisibles: 0 });
}, 20_000);
