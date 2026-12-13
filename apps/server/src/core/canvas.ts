import { hasVisibleMark, LIMITS } from "@doodle/protocol";
import type { AckFor, Mutation, Stroke } from "@doodle/protocol";

export interface CanvasLog {
  strokes: (Stroke & { done?: boolean })[];
  lastSeq: number;
  retained: number;
  ingested: number;
  visible?: { seq: number; value: boolean };
}

export function newCanvas(): CanvasLog {
  return { strokes: [], lastSeq: 0, retained: 0, ingested: 0 };
}

export function materialize(log: CanvasLog): Stroke[] {
  return log.strokes.map(({ done: _done, ...stroke }) => ({ ...stroke, points: [...stroke.points] }));
}

export function canvasVisible(log: CanvasLog): boolean {
  if (log.visible?.seq !== log.lastSeq)
    log.visible = { seq: log.lastSeq, value: hasVisibleMark(log.strokes) };
  return log.visible.value;
}

export function mutate(log: CanvasLog, seq: number, mut: Mutation): AckFor<"canvas:mut"> {
  if (seq <= log.lastSeq) return { ok: true, dup: true };
  if (seq !== log.lastSeq + 1) return { ok: false, code: "OUT_OF_SEQUENCE", expected: log.lastSeq + 1 };
  if (mut.kind === "points") {
    const stroke = log.strokes.find(({ id }) => id === mut.strokeId);
    const count = mut.points.length;
    if (
      stroke &&
      (stroke.done ||
        stroke !== log.strokes.at(-1) ||
        stroke.tool !== mut.tool ||
        stroke.color !== mut.colorId ||
        stroke.size !== mut.sizeId)
    )
      return { ok: false, code: "INVALID_PAYLOAD" };
    if (
      (!stroke && log.strokes.length >= LIMITS.strokesPerDrawingMax) ||
      (stroke?.points.length ?? 0) + count > LIMITS.pointsPerStrokeMax ||
      log.retained + count > LIMITS.pointsPerDrawingMax ||
      log.ingested + count > LIMITS.ingestedPointsMax
    )
      return { ok: false, code: "LIMIT_EXCEEDED" };
    if (stroke) {
      stroke.points.push(...mut.points);
      stroke.done = mut.done;
    } else {
      log.strokes.push({
        id: mut.strokeId,
        tool: mut.tool,
        color: mut.colorId,
        size: mut.sizeId,
        points: [...mut.points],
        done: mut.done,
      });
    }
    log.retained += count;
    log.ingested += count;
  } else if (mut.kind === "undo") {
    log.retained -= log.strokes.pop()?.points.length ?? 0;
  } else {
    log.strokes = [];
    log.retained = 0;
  }
  log.lastSeq = seq;
  return { ok: true };
}
