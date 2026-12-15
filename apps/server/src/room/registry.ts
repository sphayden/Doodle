import { randomInt, randomUUID } from "node:crypto";
import { ROOM_CAP, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@doodle/protocol";
import type { PeekAck, TimerConfig } from "@doodle/protocol";
import { Machine } from "../core/machine";
import { seeded } from "../core/rng";
import type { Scheduler } from "../core/scheduler";
import { newRoom } from "../core/state";
import type { JudgeProvider } from "../judge/provider";
import type { Logger } from "../log";
import { RoomRuntime } from "./runtime";

export class Registry {
  readonly rooms = new Map<string, RoomRuntime>();

  constructor(
    private readonly clock: Scheduler,
    private readonly provider: JudgeProvider,
    private readonly timers: TimerConfig,
    private readonly frameInterval: number,
    private readonly limit: number,
    private readonly logger: Logger,
  ) {}

  create(): RoomRuntime | undefined {
    if (this.rooms.size >= this.limit) return;
    let code: string;
    do {
      code = Array.from(
        { length: ROOM_CODE_LENGTH },
        () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)],
      ).join("");
    } while (this.rooms.has(code));
    const state = newRoom(code, this.clock.now(), this.provider.health());
    const rules = { timers: this.timers, id: randomUUID, rng: seeded(randomUUID()) };
    const room = new RoomRuntime(
      new Machine(state, rules),
      this.clock,
      this.provider,
      this.frameInterval,
      this.logger,
      () => this.rooms.delete(code),
    );
    this.rooms.set(code, room);
    return room;
  }

  peek(code: string): PeekAck {
    const room = this.rooms.get(code);
    room?.run(() => {});
    const s = room?.state.closed ? undefined : room?.state;
    return {
      ok: true,
      exists: !!s,
      phase: s?.phase ?? null,
      memberCount: s?.members.size ?? 0,
      full: s?.members.size === ROOM_CAP,
      locked: s?.settings.locked ?? false,
      hostNickname: s?.members.get(s.hostId ?? "")?.nickname ?? null,
    };
  }

  close() {
    for (const room of this.rooms.values()) room.close();
  }
}
