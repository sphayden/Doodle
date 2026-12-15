import type { Mutation, ServerEventPayload, Stroke } from "@doodle/protocol";

export function applyMutation(strokes: readonly Stroke[], mut: Mutation): Stroke[] {
  if (mut.kind === "clear") return [];
  if (mut.kind === "undo") return strokes.slice(0, -1);
  if (mut.points.length === 0) return [...strokes];
  const last = strokes.at(-1);
  if (last?.id === mut.strokeId) {
    return [...strokes.slice(0, -1), { ...last, points: [...last.points, ...mut.points] }];
  }
  return [
    ...strokes,
    {
      id: mut.strokeId,
      color: mut.colorId,
      size: mut.sizeId,
      tool: mut.tool,
      points: mut.points,
    },
  ];
}

type Chunk = {
  replayId: number;
  chunkIndex: number;
  chunkCount: number;
  strokes: Stroke[];
  blurred?: boolean;
};

export class CanvasStore {
  strokes: Stroke[] = [];
  cursor = 0;
  activeStrokeId: string | undefined;
  pending = true;
  hidden = false;
  blurred = false;
  locallyHidden = false;
  version = 0;
  private replay = -1;
  private chunks = new Map<number, Stroke[]>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.version;
  getStrokes = () => this.strokes;

  update() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  install(strokes: Stroke[], cursor: number, activeStrokeId?: string) {
    this.activeStrokeId = activeStrokeId;
    this.strokes = strokes;
    this.cursor = cursor;
    this.pending = false;
    this.update();
  }

  invalidate() {
    this.pending = true;
    this.update();
  }

  append(seq: number, mut: Mutation) {
    if (this.hidden || this.pending || seq <= this.cursor) return false;
    if (seq !== this.cursor + 1) {
      this.invalidate();
      return true;
    }
    this.install(
      applyMutation(this.strokes, mut),
      seq,
      mut.kind === "points" && !mut.done ? mut.strokeId : undefined,
    );
    return false;
  }

  chunk(chunk: Chunk, cursor = 0) {
    if (this.hidden || chunk.replayId < this.replay) return;
    if (chunk.blurred && !this.blurred) {
      this.blurred = true;
      this.update();
    }
    if (chunk.replayId > this.replay) {
      this.replay = chunk.replayId;
      this.chunks.clear();
      this.invalidate();
    }
    if (!this.pending) return;
    this.chunks.set(chunk.chunkIndex, chunk.strokes);
    if (this.chunks.size !== chunk.chunkCount) return;
    const strokes = Array.from({ length: chunk.chunkCount }, (_, i) => this.chunks.get(i) ?? []).flat();
    this.chunks.clear();
    this.install(strokes, cursor);
  }

  toggleLocalHide() {
    this.locallyHidden = !this.locallyHidden;
    this.update();
  }

  hide(blurred: boolean) {
    this.blurred ||= blurred;
    if (!blurred) {
      this.hidden = true;
      this.strokes = [];
      this.chunks.clear();
    }
    this.update();
  }
}

type CanvasMap = Map<string, CanvasStore>;
function get(map: CanvasMap, id: string) {
  let store = map.get(id);
  if (!store) {
    store = new CanvasStore();
    map.set(id, store);
  }
  return store;
}

const live = new Map<string, CanvasStore>();
const frozen = new Map<string, CanvasStore>();
export const liveCanvas = (id: string) => get(live, id);
export const galleryCanvas = (id: string) => get(frozen, id);
export function resetLive() {
  live.clear();
}
export function invalidateGallery() {
  for (const store of frozen.values()) store.invalidate();
}
export function resetGallery() {
  frozen.clear();
}

export function installBaseline(event: ServerEventPayload<"canvas:baseline">) {
  liveCanvas(event.canvasId).chunk(event, event.throughSeq);
}
