import { LIMITS } from "@doodle/protocol";
import type { AckFor, CommandPayload, ErrorCode, Mutation, RoomSnapshot, Stroke } from "@doodle/protocol";
import { now } from "../clock";
import { applyMutation, CanvasStore } from "../canvas/canvasStore";

type SendMutation = (
  payload: CommandPayload<"canvas:mut">,
) => Promise<AckFor<"canvas:mut"> | { ok: false; code: "NETWORK" }>;

export class Outbox {
  readonly preview = new CanvasStore();
  readonly accepted = new CanvasStore();
  roundId: string | null = null;
  private queue: Mutation[] = [];
  private sentHead = false;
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
    this.sentHead = false;
    this.accepted.install([], 0);
    this.preview.install([], 0);
  }

  update(room: RoomSnapshot) {
    if (room.roundId !== this.roundId) this.reset(room.roundId);
    this.room = room;
    if (room.phase !== "drawing" || room.you.submitted) {
      this.queue = [];
      this.sentHead = false;
    }
  }

  bind(send: SendMutation, strokes: Stroke[], throughSeq: number) {
    const alreadyAccepted = Math.max(0, throughSeq - this.accepted.cursor);
    this.queue = this.canDraw() ? this.queue.slice(alreadyAccepted) : [];
    if (alreadyAccepted || !this.queue.length) this.sentHead = false;
    this.generation++;
    this.running = null;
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
    // Once assigned a sequence, the head must survive an uncertain ack unchanged.
    if (
      this.queue.length > Number(this.sentHead) &&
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
    if (this.running) return this.running;
    if (!this.online || !this.canDraw() || !this.send || !this.roundId) return false;
    if (!this.queue.length) return true;
    const generation = this.generation;
    try {
      this.running = this.drain(generation, this.roundId, this.send);
      return await this.running;
    } finally {
      if (generation === this.generation) this.running = null;
    }
  }

  private async drain(generation: number, roundId: string, send: SendMutation) {
    while (this.queue.length && this.online && this.canDraw()) {
      const mut = this.queue[0]!;
      const seq = this.accepted.cursor + 1;
      this.sentHead = true;
      const ack = await send({ roundId, seq, mut });
      if (generation !== this.generation) return false;
      if (!ack.ok) {
        if (ack.code === "NETWORK") {
          if (this.online && this.canDraw()) this.onFailure?.(ack.code);
          return false;
        }
        this.queue = [];
        this.sentHead = false;
        this.preview.install(this.accepted.strokes, this.accepted.cursor);
        this.onFailure?.(ack.code);
        return false;
      }
      this.queue.shift();
      this.sentHead = false;
      this.accepted.install(applyMutation(this.accepted.strokes, mut), seq);
    }
    return this.queue.length === 0 && this.online && !!this.canDraw();
  }
}

export const drawingOutbox = new Outbox();
