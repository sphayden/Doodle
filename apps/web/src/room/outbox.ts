import { LIMITS } from "@doodle/protocol";
import type { AckFor, CommandPayload, ErrorCode, Mutation, RoomSnapshot, Stroke } from "@doodle/protocol";
import { now } from "../clock";
import { applyMutation, CanvasStore } from "../canvas/canvasStore";

type SendMutation = (
  payload: CommandPayload<"canvas:mut">,
) => Promise<AckFor<"canvas:mut"> | { ok: false; code: "NETWORK" }>;

const windowSize = 4;

export class Outbox {
  readonly preview = new CanvasStore();
  readonly accepted = new CanvasStore();
  roundId: string | null = null;
  private queue: Mutation[] = [];
  private pending: ReturnType<SendMutation>[] = [];
  private generation = 0;
  private running: Promise<boolean> | null = null;
  private online = false;
  private room: RoomSnapshot | null = null;
  private send?: SendMutation;
  onFailure?: (code: ErrorCode | "NETWORK") => void;

  reset(roundId: string | null = null) {
    this.roundId = roundId;
    this.generation++;
    this.running = null;
    this.queue = [];
    this.pending = [];
    this.accepted.install([], 0);
    this.preview.install([], 0);
  }

  update(room: RoomSnapshot) {
    if (room.roundId !== this.roundId) this.reset(room.roundId);
    this.room = room;
    if (room.phase !== "drawing" || room.you.submitted) this.queue.length = this.pending.length;
  }

  bind(send: SendMutation, strokes: Stroke[], throughSeq: number) {
    const alreadyAccepted = Math.max(0, throughSeq - this.accepted.cursor);
    this.queue = this.canDraw() ? this.queue.slice(alreadyAccepted) : [];
    this.generation++;
    this.running = null;
    this.pending = [];
    this.accepted.install(strokes, throughSeq);
    this.preview.install(this.queue.reduce(applyMutation, strokes), throughSeq + this.queue.length);
    this.send = send;
    this.online = true;
    void this.flush();
  }

  disconnect() {
    this.online = false;
  }

  canDraw() {
    const room = this.room;
    const time = now();
    return (
      room?.view.phase === "drawing" &&
      room.roundId === this.roundId &&
      room.you.inRound &&
      !room.you.submitted &&
      time >= (room.startsAt ?? 0) &&
      time < Math.min(room.deadlineAt ?? Infinity, room.view.endCheck?.endsAt ?? Infinity)
    );
  }

  push(mut: Mutation) {
    if (!this.canDraw()) return;
    const tail = this.queue.at(-1);
    if (
      this.queue.length > this.pending.length &&
      tail?.kind === "points" &&
      mut.kind === "points" &&
      !tail.done &&
      tail.strokeId === mut.strokeId &&
      tail.tool === mut.tool &&
      tail.colorId === mut.colorId &&
      tail.sizeId === mut.sizeId &&
      tail.points.length + mut.points.length <= LIMITS.pointsPerBatchMax
    ) {
      this.queue[this.queue.length - 1] = {
        ...tail,
        points: [...tail.points, ...mut.points],
        done: mut.done,
      };
    } else {
      this.queue.push(mut);
    }
    this.preview.install(applyMutation(this.preview.strokes, mut), this.accepted.cursor + this.queue.length);
    void this.flush();
  }

  async flush(): Promise<boolean> {
    this.fillWindow();
    if (this.running) return this.running;
    if (!this.pending.length) return this.queue.length === 0 && this.online && !!this.canDraw();
    const generation = this.generation;
    try {
      this.running = this.drain(generation);
      return await this.running;
    } finally {
      if (generation === this.generation) this.running = null;
    }
  }

  private fillWindow() {
    if (!this.online || !this.canDraw() || !this.send || !this.roundId) return;
    // Send in seq order and keep the in-flight prefix immutable until acknowledged.
    while (this.pending.length < Math.min(windowSize, this.queue.length)) {
      const index = this.pending.length;
      this.pending.push(
        this.send({
          roundId: this.roundId,
          seq: this.accepted.cursor + 1 + index,
          mut: this.queue[index]!,
        }),
      );
    }
  }

  private async drain(generation: number) {
    while (this.pending.length) {
      const ack = await this.pending[0]!;
      if (generation !== this.generation) return false;
      if (!ack.ok) {
        if (ack.code === "NETWORK" || ack.code === "OUT_OF_SEQUENCE") {
          if (this.online) {
            this.online = false;
            this.onFailure?.(ack.code);
          }
        } else {
          // Later commands cannot advance the server cursor past a rejected sequence.
          this.queue = [];
          this.pending = [];
          this.preview.install(this.accepted.strokes, this.accepted.cursor);
          this.onFailure?.(ack.code);
        }
        return false;
      }
      const mut = this.queue.shift()!;
      this.pending.shift();
      this.accepted.install(applyMutation(this.accepted.strokes, mut), this.accepted.cursor + 1);
      this.fillWindow();
    }
    return this.queue.length === 0 && this.online && !!this.canDraw();
  }
}

export const drawingOutbox = new Outbox();
