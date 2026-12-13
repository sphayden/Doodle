import { LIMITS } from "@doodle/protocol";
import type { FrameItem, ServerEventPayload, Stroke } from "@doodle/protocol";
import { materialize } from "../core/canvas";
import type { Scheduler, TimerHandle } from "../core/scheduler";
import type { Member, RoomState, Round } from "../core/state";
import { canSeeCanvas } from "../core/visibility";
import type { GameSocket } from "../net/sessions";

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
type Chunk = Stroke[];

function chunks(strokes: Stroke[]): Chunk[] {
  const result: Chunk[] = [[]];
  let used = 1024; // Room, replay and Socket.IO framing metadata.
  for (const stroke of strokes) {
    const size = bytes(stroke) + 1;
    if (used + size > LIMITS.baselineChunkBytes && result.at(-1)!.length) {
      result.push([]);
      used = 1024;
    }
    result.at(-1)!.push(stroke);
    used += size;
  }
  return result;
}

interface Replay {
  id: number;
  cursor: number;
  chunks: Chunk[];
  index: number;
  catchUp: FrameItem[];
  bytes: number;
}

interface Delivery {
  socket: GameSocket;
  view: string[];
  installed: Map<string, number>;
  pending: Map<string, Replay>;
  dirty: Set<string>;
  frame: FrameItem[];
  frameBytes: number;
  queued: number;
  inFlight: number;
  release: () => void;
  gallery?: { round: Round; entries: string[]; replay?: Replay };
  drain: () => void;
}

export class Fanout {
  private readonly viewers = new Map<string, Delivery>();
  private nextReplay = 1;
  private timer?: TimerHandle;
  private roundId?: string;
  highWater = { transport: 0, deferred: 0 };

  constructor(
    private readonly state: RoomState,
    private readonly clock: Scheduler,
    private readonly interval: number,
    private readonly enqueue: (callback: () => void) => void,
  ) {}

  get flushPending() {
    return this.timer !== undefined;
  }

  attach(memberId: string, socket: GameSocket) {
    this.detach(memberId);
    const conn = socket.conn;
    const viewer: Delivery = {
      socket,
      view: [],
      installed: new Map(),
      pending: new Map(),
      dirty: new Set(),
      frame: [],
      frameBytes: 0,
      queued: 0,
      inFlight: 0,
      drain: () => {
        viewer.inFlight = 0;
        queueMicrotask(() => {
          if (this.viewers.get(memberId) === viewer) this.enqueue(() => this.pump(viewer));
        });
      },
      release: () => {
        transport.off("drain", viewer.drain);
        conn.off("packetCreate", packetCreate);
        conn.off("flush", flush);
        conn.off("upgrade", upgrade);
      },
    };
    const packetCreate = (packet: { data?: unknown }) => {
      viewer.queued +=
        (typeof packet.data === "string" ? Buffer.byteLength(packet.data) : bytes(packet.data ?? "")) + 8;
      const outstanding = viewer.queued + viewer.inFlight;
      this.highWater.transport = Math.max(this.highWater.transport, outstanding);
      // Control messages and acks also share the transport. A peer that stops draining
      // cannot accumulate an unbounded queue of those messages.
      if (outstanding > LIMITS.sendBudgetBytes)
        queueMicrotask(() => {
          if (this.viewers.get(memberId) === viewer) socket.disconnect(true);
        });
    };
    const flush = () => {
      viewer.inFlight += viewer.queued;
      viewer.queued = 0;
    };
    let transport = conn.transport;
    const upgrade = () => {
      transport.off("drain", viewer.drain);
      transport = conn.transport;
      transport.on("drain", viewer.drain);
      viewer.drain();
    };
    this.viewers.set(memberId, viewer);
    conn.on("packetCreate", packetCreate);
    conn.on("flush", flush);
    conn.on("upgrade", upgrade);
    transport.on("drain", viewer.drain);
  }

  detach(memberId: string) {
    const delivery = this.viewers.get(memberId);
    if (!delivery) return;
    delivery.release();
    this.viewers.delete(memberId);
  }

  private member(viewer: Delivery): Member | undefined {
    const { socket } = viewer;
    const binding = socket.data.binding;
    const member = binding && this.state.members.get(binding.memberId);
    if (
      member?.connected &&
      member.connGen === binding?.connGen &&
      socket.connected &&
      binding.roomCode === this.state.code
    )
      return member;
  }

  private eligible(v: Delivery, canvasId: string) {
    const m = this.member(v);
    return (
      !!m &&
      this.roundId === this.state.round?.id &&
      v.view.includes(canvasId) &&
      canSeeCanvas(this.state, m, canvasId)
    );
  }

  private deferred(v: Delivery): number {
    return (
      v.frameBytes +
      (v.gallery?.replay?.bytes ?? 0) +
      [...v.pending.values()].reduce((total, job) => total + job.bytes, 0)
    );
  }

  private observe(v: Delivery) {
    this.highWater.deferred = Math.max(this.highWater.deferred, this.deferred(v));
  }

  private fits(v: Delivery, size: number) {
    return v.queued + v.inFlight + size <= LIMITS.sendBudgetBytes - LIMITS.baselineChunkBytes;
  }

  phaseChanged() {
    const next = this.state.phase === "drawing" ? this.state.round?.id : undefined;
    if (next === this.roundId) return;
    this.roundId = next;
    this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    for (const viewer of this.viewers.values()) {
      viewer.view = [];
      viewer.pending.clear();
      viewer.installed.clear();
      viewer.dirty.clear();
      viewer.frame = [];
      viewer.frameBytes = 0;
      if (next) viewer.gallery = undefined;
    }
  }

  close() {
    this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    for (const id of this.viewers.keys()) this.detach(id);
  }

  declare(memberId: string, ids: string[]) {
    const v = this.viewers.get(memberId);
    if (!v) return;
    v.view = [...new Set(ids)];
    for (const id of new Set([...v.installed.keys(), ...v.pending.keys(), ...v.dirty])) {
      if (!v.view.includes(id)) this.cancel(v, id);
    }
    this.sync(
      memberId,
      v.view.filter((id) => !v.installed.has(id) && !v.pending.has(id)),
    );
  }

  sync(memberId: string, ids?: string[]) {
    const v = this.viewers.get(memberId);
    if (!v) return;
    for (const id of ids ?? v.view) {
      if (!this.eligible(v, id) || v.pending.has(id)) continue;
      this.cancel(v, id);
      v.dirty.add(id);
    }
    this.pump(v);
  }

  private cancel(v: Delivery, id: string) {
    v.installed.delete(id);
    v.pending.delete(id);
    v.dirty.delete(id);
    v.frame = v.frame.filter((item) => item.canvasId !== id);
    v.frameBytes = v.frame.reduce((sum, item) => sum + bytes(item), 0);
  }

  private replay(strokes: Stroke[], cursor: number): Replay {
    return {
      id: this.nextReplay++,
      cursor,
      chunks: chunks(strokes),
      index: 0,
      catchUp: [],
      bytes: bytes(strokes),
    };
  }

  mutation(item: FrameItem) {
    const size = bytes(item);
    let hasFrame = false;
    for (const v of this.viewers.values()) {
      if (!this.eligible(v, item.canvasId)) continue;
      const job = v.pending.get(item.canvasId);
      if (this.deferred(v) + size > LIMITS.deferredBudgetBytes) {
        this.cancel(v, item.canvasId);
        v.dirty.add(item.canvasId);
        this.pump(v);
      } else if (job && item.seq > job.cursor) {
        job.catchUp.push(item);
        job.bytes += size;
      } else if ((v.installed.get(item.canvasId) ?? Infinity) < item.seq) {
        v.frame.push(item);
        v.frameBytes += size;
        hasFrame = true;
      }
      this.observe(v);
    }
    if (hasFrame && !this.timer) {
      this.timer = this.clock.setTimeout(
        () =>
          this.enqueue(() => {
            this.timer = undefined;
            this.flush();
          }),
        this.interval,
      );
    }
  }

  private frame(v: Delivery, items: FrameItem[]): boolean {
    if (!items.length) return true;
    const payload = { roundId: this.roundId!, items };
    if (!this.fits(v, bytes(payload) + 64)) return false;
    v.socket.emit("canvas:frame", payload);
    return true;
  }

  private flush() {
    for (const v of this.viewers.values()) {
      const items = v.frame.filter(
        (item) => this.eligible(v, item.canvasId) && item.seq > (v.installed.get(item.canvasId) ?? Infinity),
      );
      v.frame = [];
      v.frameBytes = 0;
      if (this.frame(v, items)) for (const item of items) v.installed.set(item.canvasId, item.seq);
      else
        for (const id of new Set(items.map((item) => item.canvasId))) {
          this.cancel(v, id);
          v.dirty.add(id);
        }
      this.pump(v);
    }
  }

  gallery(memberId: string, round: Round) {
    const v = this.viewers.get(memberId);
    if (!v || v.gallery?.round === round) return;
    v.gallery = { round, entries: [...(round.judging?.entries ?? [])] };
    this.pump(v);
  }

  hidden(event: ServerEventPayload<"canvas:hidden">) {
    for (const v of this.viewers.values()) {
      const m = this.member(v);
      if (!m) continue;
      if ("canvasId" in event) {
        if (
          !v.view.includes(event.canvasId) ||
          !this.roundId ||
          m.id === event.canvasId ||
          (m.role === "player" &&
            this.state.round?.canvases.has(m.id) &&
            !this.state.round.submitted.has(m.id))
        )
          continue;
        this.cancel(v, event.canvasId);
      }
      v.socket.emit("canvas:hidden", event);
    }
  }

  private pump(v: Delivery) {
    if (!this.member(v)) return;
    for (const id of v.view) {
      if (!this.eligible(v, id)) {
        this.cancel(v, id);
        continue;
      }
      let job = v.pending.get(id);
      if (!job && v.dirty.has(id)) {
        const log = this.state.round!.canvases.get(id)!;
        const fresh = this.replay(materialize(log), log.lastSeq);
        if (this.deferred(v) + fresh.bytes > LIMITS.deferredBudgetBytes) continue;
        job = fresh;
        v.dirty.delete(id);
        v.pending.set(id, job);
        this.observe(v);
      }
      if (!job) continue;
      while (job.index < job.chunks.length) {
        if (!this.eligible(v, id)) return;
        const payload = {
          roundId: this.roundId!,
          canvasId: id,
          replayId: job.id,
          throughSeq: job.cursor,
          chunkCount: job.chunks.length,
          chunkIndex: job.index,
          strokes: job.chunks[job.index]!,
        };
        if (!this.fits(v, bytes(payload) + 64)) return;
        v.socket.emit("canvas:baseline", payload);
        job.index++;
      }
      while (job.catchUp.length) {
        if (!this.eligible(v, id)) return;
        const items = job.catchUp.slice(0, 32);
        if (!this.frame(v, items)) return;
        job.cursor = items.at(-1)!.seq;
        job.catchUp.splice(0, items.length);
        job.bytes -= items.reduce((sum, item) => sum + bytes(item), 0);
      }
      v.installed.set(id, job.cursor);
      v.pending.delete(id);
    }
    const gallery = v.gallery;
    const gameId = this.state.gameId;
    if (!gallery || !gameId || !["judging", "results", "gameOver"].includes(this.state.phase)) return;
    const { round } = gallery;
    while (gallery.entries.length) {
      const id = gallery.entries[0]!;
      const entry = round.entries.find((e) => e.entryId === id)!;
      if (!round.judging?.entries.has(id)) {
        gallery.entries.shift();
        gallery.replay = undefined;
        continue;
      }
      const log = round.canvases.get(entry.memberId)!;
      if (!gallery.replay) {
        const fresh = this.replay(materialize(log), log.lastSeq);
        if (this.deferred(v) + fresh.bytes > LIMITS.deferredBudgetBytes) return;
        gallery.replay = fresh;
        this.observe(v);
      }
      const job = gallery.replay;
      while (job.index < job.chunks.length) {
        if (!this.member(v)) return;
        const payload = {
          gameId,
          roundId: round.id,
          roundNumber: round.number,
          entryId: id,
          replayId: job.id,
          chunkCount: job.chunks.length,
          chunkIndex: job.index,
          blurred: round.blurred.has(id),
          strokes: job.chunks[job.index]!,
        };
        if (!this.fits(v, bytes(payload) + 64)) return;
        v.socket.emit("gallery:entry", payload);
        job.index++;
      }
      gallery.entries.shift();
      gallery.replay = undefined;
    }
    v.gallery = undefined;
  }
}
