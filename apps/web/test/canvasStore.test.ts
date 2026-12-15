import type { Stroke } from "@doodle/protocol";
import { expect, it } from "vitest";
import { CanvasStore } from "../src/canvas/canvasStore";

const stroke: Stroke = { id: "ink", color: "ink", size: 0, tool: "pen", points: [[0.5, 0.5]] };

it("keeps local hide independent of blur, replay and the authoritative cursor", () => {
  const store = new CanvasStore();
  const otherViewer = new CanvasStore();
  store.install([stroke], 3);
  store.toggleLocalHide();
  expect(otherViewer.locallyHidden).toBe(false);
  expect(store.hidden).toBe(false);
  expect(store.blurred).toBe(false);
  expect(store.strokes).toEqual([stroke]);
  expect(store.append(4, { kind: "clear" })).toBe(false);
  store.hide(true);
  store.toggleLocalHide();
  expect(store).toMatchObject({ locallyHidden: false, hidden: false, blurred: true, cursor: 4 });
});

it("requests a resync once on a gap and installs out-of-order chunks atomically", () => {
  const store = new CanvasStore();
  store.install([], 2);
  expect(store.append(4, { kind: "clear" })).toBe(true);
  expect(store.append(5, { kind: "clear" })).toBe(false);
  const chunk = { replayId: 1, chunkCount: 2 };
  store.chunk({ ...chunk, chunkIndex: 1, strokes: [stroke] }, 5);
  expect(store).toMatchObject({ pending: true, strokes: [], cursor: 2 });
  store.chunk({ ...chunk, chunkIndex: 0, strokes: [{ ...stroke, id: "first" }] }, 5);
  expect(store).toMatchObject({ pending: false, strokes: [{ id: "first" }, stroke], cursor: 5 });
});
