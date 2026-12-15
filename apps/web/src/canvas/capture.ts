import { LIMITS } from "@doodle/protocol";
import type { Point, Stroke } from "@doodle/protocol";
import { useCallback, useEffect, useMemo } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { now } from "../clock";
import { drawingOutbox as outbox } from "../room/outbox";

type Brush = Pick<Stroke, "tool" | "color" | "size">;
const batchInterval = 50;
const quantize = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

class Capture {
  draft?: Stroke;
  private pointer?: number;
  private sent = 0;
  private roomBudget = 0;
  private ingested = 0;
  private timer?: ReturnType<typeof setInterval>;

  active = () => this.draft;

  start(event: ReactPointerEvent<HTMLCanvasElement>, brush: Brush) {
    if (this.draft || !event.isPrimary || event.button !== 0 || !outbox.canDraw()) return;
    const strokes = outbox.preview.strokes;
    if (strokes.length >= LIMITS.strokesPerDrawingMax) return;
    this.roomBudget =
      LIMITS.pointsPerDrawingMax - strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    if (this.roomBudget <= 0 || this.ingested >= LIMITS.ingestedPointsMax) return;
    this.draft = {
      ...brush,
      id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
      points: [],
    };
    this.pointer = event.pointerId;
    this.sent = 0;
    event.currentTarget.setPointerCapture(event.pointerId);
    this.move(event);
    this.timer = setInterval(() => this.batch(false), batchInterval);
  }

  move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const draft = this.draft;
    if (!draft || this.pointer !== event.pointerId || !outbox.canDraw()) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const coalesced = event.nativeEvent.getCoalescedEvents?.();
    for (const sample of coalesced?.length ? coalesced : [event.nativeEvent]) {
      if (
        draft.points.length >= Math.min(this.roomBudget, LIMITS.pointsPerStrokeMax) ||
        this.ingested >= LIMITS.ingestedPointsMax
      )
        break;
      const point: Point = [
        quantize((sample.clientX - rect.left) / rect.width),
        quantize((sample.clientY - rect.top) / rect.height),
      ];
      if (sample.pointerType === "pen") point.push(quantize(sample.pressure));
      const last = draft.points.at(-1);
      if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.0015) continue;
      draft.points.push(point);
      this.ingested++;
    }
    outbox.preview.update();
  };

  private batch(done: boolean) {
    const draft = this.draft;
    if (!draft) return;
    while (this.sent < draft.points.length) {
      const points = draft.points.slice(this.sent, this.sent + LIMITS.pointsPerBatchMax);
      this.sent += points.length;
      outbox.push({
        kind: "points",
        strokeId: draft.id,
        tool: draft.tool,
        colorId: draft.color,
        sizeId: draft.size,
        points,
        done: done && this.sent === draft.points.length,
      });
      if (done && this.sent === draft.points.length) return;
    }
    if (done && this.sent)
      outbox.push({
        kind: "points",
        strokeId: draft.id,
        tool: draft.tool,
        colorId: draft.color,
        sizeId: draft.size,
        points: [],
        done: true,
      });
  }

  flushPoints = () => this.batch(false);

  finish = () => {
    clearInterval(this.timer);
    this.batch(true);
    this.draft = undefined;
    this.pointer = undefined;
    outbox.preview.update();
  };

  end = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId === this.pointer) this.finish();
  };

  dispose = () => {
    clearInterval(this.timer);
  };
}

export function useCapture(brush: Brush, enabled: boolean, cutoff: number) {
  const capture = useMemo(() => new Capture(), []);
  useEffect(() => capture.dispose, [capture]);
  useEffect(() => {
    // Send the last partial batch before the authoritative cutoff, while drawing is still open.
    const timer = setTimeout(capture.flushPoints, Math.max(0, cutoff - now() - batchInterval / 2));
    return () => clearTimeout(timer);
  }, [capture, cutoff]);
  const start = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (enabled) capture.start(event, brush);
    },
    [brush, capture, enabled],
  );
  return useMemo(
    () => ({
      active: capture.active,
      finish: capture.finish,
      onPointerDown: start,
      onPointerMove: capture.move,
      onPointerUp: capture.end,
      onPointerCancel: capture.end,
      onLostPointerCapture: capture.end,
    }),
    [capture, start],
  );
}
