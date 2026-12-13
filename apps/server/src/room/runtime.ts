import { randomBytes } from "node:crypto";
import type { AckError, ParsedCommand, Role, SessionAck } from "@doodle/protocol";
import { materialize } from "../core/canvas";
import type { Machine } from "../core/machine";
import type { Action, Reply } from "../core/machine";
import { project } from "../core/project";
import type { Scheduler, TimerHandle } from "../core/scheduler";
import type { Member } from "../core/state";
import { nextWake } from "../core/wake";
import { JudgeOutputSchema } from "../judge/provider";
import type { JudgeOutput, JudgeProvider } from "../judge/provider";
import type { Logger } from "../log";
import type { GameSocket } from "../net/sessions";
import { Fanout } from "./fanout";

const secret = () => randomBytes(24).toString("base64url");

export class RoomRuntime {
  private readonly sockets = new Map<string, GameSocket>();
  private readonly queue: (() => void)[] = [];
  private running = false;
  private wake?: TimerHandle;
  private wakeAt = Infinity;
  private judge?: { key: string; controller: AbortController };
  private disposed = false;
  private galleryRound?: string;
  readonly fanout: Fanout;

  constructor(
    readonly machine: Machine,
    private readonly clock: Scheduler,
    private readonly provider: JudgeProvider,
    frameInterval: number,
    private readonly logger: Logger,
    private readonly onClose: () => void,
  ) {
    this.fanout = new Fanout(machine.state, clock, frameInterval, (callback) => this.run(callback));
  }

  get state() {
    return this.machine.state;
  }
  get deadlinePending() {
    return this.wake !== undefined;
  }

  run(callback: () => void) {
    if (this.disposed) return;
    this.queue.push(callback);
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job && !this.disposed; job = this.queue.shift()) {
        this.machine.setHealth(this.provider.health());
        this.machine.catchUp(this.clock.now());
        job();
        this.publish();
        this.arm();
        this.reconcileJudge();
      }
    } finally {
      this.running = false;
    }
  }

  private arm() {
    const next = nextWake(this.state, this.machine.rules);
    if (next === this.wakeAt) return;
    this.clock.clearTimeout(this.wake);
    this.wake = undefined;
    this.wakeAt = next;
    if (Number.isFinite(next)) {
      const phaseGen = this.state.phaseGen;
      const handle = this.clock.setTimeout(() => {
        if (this.wake !== handle) return;
        this.wakeAt = Infinity;
        this.wake = undefined;
        if (phaseGen !== this.state.phaseGen && nextWake(this.state, this.machine.rules) > this.clock.now()) {
          this.arm();
          return;
        }
        this.run(() => {});
      }, next - this.clock.now());
      this.wake = handle;
    }
  }

  private reconcileJudge() {
    const s = this.state;
    const r = s.round;
    const attempt = s.phase === "judging" && !s.closed ? r?.judging?.ai?.attempt : undefined;
    const gen = s.phaseGen;
    const key = attempt && r ? `${r.id}/${gen}/${attempt}` : undefined;
    if (key === this.judge?.key) return;
    this.judge?.controller.abort();
    this.judge = undefined;
    if (!key || !r || !attempt) return;
    const controller = new AbortController();
    this.judge = { key, controller };
    const input = this.machine.judgeInput();
    const complete = (output: unknown) => {
      if (controller.signal.aborted) return;
      const parsed = JudgeOutputSchema.safeParse(output);
      const result: JudgeOutput = parsed.success
        ? parsed.data
        : { status: "unavailable", reason: "invalid_output" };
      try {
        this.run(() => this.machine.resolveJudge(r.id, gen, attempt, result, this.clock.now()));
      } catch {
        this.logger.error("Judge completion failed", { roomCode: s.code });
      }
    };
    void Promise.resolve()
      .then(() => (controller.signal.aborted ? undefined : this.provider.judge(input, controller.signal)))
      .then(complete, () => complete({ status: "unavailable", reason: "provider_error" }));
  }

  private bind(socket: GameSocket, member: Member) {
    socket.data.binding = { roomCode: this.state.code, memberId: member.id, connGen: member.connGen };
    this.sockets.set(member.id, socket);
    this.fanout.attach(member.id, socket);
  }

  private find(socket: GameSocket): Member | undefined {
    const binding = socket.data.binding;
    if (binding?.roomCode !== this.state.code || this.sockets.get(binding.memberId) !== socket) return;
    const member = this.state.members.get(binding.memberId);
    if (member?.connGen === binding.connGen && member.connected) return member;
  }

  private unbind(memberId: string) {
    const socket = this.sockets.get(memberId);
    this.sockets.delete(memberId);
    this.fanout.detach(memberId);
    if (socket?.data.binding?.roomCode === this.state.code) socket.data.binding = undefined;
    return socket;
  }

  private session(member: Member): SessionAck {
    const canvas = this.state.round?.canvases.get(member.id);
    const ownCanvas =
      this.state.phase === "drawing" && canvas
        ? { throughSeq: canvas.lastSeq, strokes: materialize(canvas) }
        : null;
    return {
      ok: true,
      roomCode: this.state.code,
      memberId: member.id,
      nickname: member.nickname,
      resumeToken: member.resumeToken,
      bindingProof: member.bindingProof,
      snapshot: project(this.state, member, this.clock.now(), this.machine.rules),
      ownCanvas,
    };
  }

  join(socket: GameSocket, nickname: string, role: Role, ack: (result: SessionAck | AckError) => void) {
    this.run(() => {
      const member = this.machine.join(nickname, role, secret(), secret(), this.clock.now());
      if ("ok" in member) {
        ack(member);
        return;
      }
      this.bind(socket, member);
      ack(this.session(member));
      this.initialGallery(member.id);
    });
  }

  resume(
    socket: GameSocket,
    data: ParsedCommand<"session:resume">,
    ack: (result: SessionAck | AckError) => void,
  ) {
    this.run(() => {
      const member = [...this.state.members.values()].find((m) => m.resumeToken === data.resumeToken);
      if (!member || this.state.closed) {
        ack({ ok: false, code: "INVALID_TOKEN" });
        return;
      }
      const proofMatches = data.bindingProof === member.bindingProof;
      if (member.connected && !data.takeover && !proofMatches) {
        ack({ ok: false, code: "SEAT_IN_USE" });
        return;
      }
      const old = this.unbind(member.id);
      if (!proofMatches) old?.emit("session:replaced", { roomCode: this.state.code });
      this.machine.reconnect(member, secret(), this.clock.now());
      this.bind(socket, member);
      ack(this.session(member));
      this.initialGallery(member.id);
    });
  }

  dispatch(socket: GameSocket, action: Action, ack: (result: Reply) => void) {
    this.run(() => {
      const member = this.find(socket);
      ack(
        member ? this.machine.dispatch(member, action, this.clock.now()) : { ok: false, code: "NOT_IN_ROOM" },
      );
    });
  }

  disconnect(socket: GameSocket) {
    this.run(() => {
      const member = this.find(socket);
      if (!member) return;
      this.unbind(member.id);
      this.machine.disconnect(member, this.clock.now());
    });
  }

  private initialGallery(memberId: string) {
    if (this.state.round && (this.state.phase === "judging" || this.state.phase === "results")) {
      this.fanout.gallery(memberId, this.state.round);
    }
  }

  private publish() {
    const s = this.state;
    this.fanout.phaseChanged();
    const effects = this.machine.effects.splice(0);
    for (const effect of effects)
      if (effect.kind === "remove") {
        const socket = this.unbind(effect.memberId);
        if (effect.kicked) socket?.emit("room:kicked", { roomCode: s.code });
      }
    if (s.closed) {
      this.close();
      return;
    }
    if (this.machine.snapshotDirty) {
      this.machine.snapshotDirty = false;
      for (const [id, socket] of this.sockets) {
        const member = s.members.get(id);
        if (member) socket.emit("room:snapshot", project(s, member, this.clock.now(), this.machine.rules));
      }
    }
    for (const effect of effects) {
      switch (effect.kind) {
        case "notice":
          for (const socket of this.sockets.values()) socket.emit("room:notice", effect.notice);
          break;
        case "mutation":
          this.fanout.mutation(effect.item);
          break;
        case "hidden":
          this.fanout.hidden(effect.event);
          break;
        case "view":
          this.fanout.declare(effect.memberId, effect.ids ?? []);
          break;
        case "sync":
          this.fanout.sync(effect.memberId, effect.ids);
          break;
        case "gallery": {
          const round =
            s.round?.number === effect.roundNumber
              ? s.round
              : s.archives.find((r) => r.number === effect.roundNumber);
          if (round) this.fanout.gallery(effect.memberId, round);
          break;
        }
      }
    }
    if (s.round && (s.phase === "judging" || s.phase === "results") && s.round.id !== this.galleryRound) {
      this.galleryRound = s.round.id;
      for (const id of this.sockets.keys()) this.fanout.gallery(id, s.round);
    }
  }

  close() {
    if (this.disposed) return;
    this.disposed = true;
    this.state.closed = true;
    this.clock.clearTimeout(this.wake);
    this.wake = undefined;
    this.wakeAt = Infinity;
    this.judge?.controller.abort();
    this.judge = undefined;
    for (const id of this.sockets.keys()) this.unbind(id)?.emit("room:closed", { roomCode: this.state.code });
    this.fanout.close();
    this.onClose();
  }
}
