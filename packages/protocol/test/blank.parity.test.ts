import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BRUSH_SIZES, CANVAS, hasVisibleMark, strokeOutline } from "../src/index";
import type { Stroke } from "../src/index";
import { fixtures, generateDrawings, stroke } from "./blank.corpus";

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
  return samples.size > 0;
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

it.each(fixtures)("screens a %s", (_label, strokes, visible) => {
  expect(raster(strokes)).toBe(visible);
  expect(hasVisibleMark(strokes)).toBe(visible);
});

it("compares the canvas grid and outline candidates on 10,000 seeded drawings", () => {
  const corpus = [...fixtures.map(([, strokes]) => strokes), ...generateDrawings(10_000)];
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
    raster: "2x2 logical pixel samples; nonzero fill; any covered sample",
    ...counters,
    maximalDrawingPoints: 12_000,
    outlineP99Ms: durations[Math.ceil(durations.length * 0.99) - 1],
    perfectFreehandModuleGzipBytes: gzipSync(readFileSync(new URL(import.meta.resolve("perfect-freehand"))))
      .length,
  };
  const results = new URL("../../../reports/", import.meta.url);
  mkdirSync(results, { recursive: true });
  writeFileSync(new URL("blank-parity.json", results), JSON.stringify(report, null, 2) + "\n");
  expect(counters.outline).toEqual({ falseBlanks: 0, falseVisibles: 0 });
}, 20_000);
