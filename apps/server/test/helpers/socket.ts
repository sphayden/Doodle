import { PROTOCOL_VERSION, serverEventSchemas } from "@doodle/protocol";
import type {
  AckFor,
  ClientToServerEvents,
  CommandName,
  CommandPayload,
  RoomSnapshot,
  ServerEventName,
  ServerEventPayload,
  ServerToClientEvents,
  SessionAck,
} from "@doodle/protocol";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { expect } from "vitest";
import { readConfig } from "../../src/config";
import { FakeScheduler } from "../../src/core/scheduler";
import { startServer } from "../../src/server";
import { point } from "./points";

export class Peer {
  readonly log: { name: string; data: unknown }[] = [];
  constructor(readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>) {
    socket.onAny((name, data) => this.log.push({ name, data }));
  }

  events<K extends ServerEventName>(name: K): ServerEventPayload<K>[] {
    return this.log
      .filter((event) => event.name === name)
      .map((event) => serverEventSchemas[name].parse(event.data) as ServerEventPayload<K>);
  }

  get snapshot(): RoomSnapshot {
    const snapshot = this.events("room:snapshot").at(-1);
    if (!snapshot) throw new Error("Missing room snapshot");
    return snapshot;
  }

  raw(name: string, ...args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const emit = this.socket.timeout(1800).emit.bind(this.socket) as (
        name: string,
        ...args: unknown[]
      ) => void;
      emit(name, ...args, (error: Error | null, result: unknown) =>
        error ? reject(error) : resolve(result),
      );
    });
  }

  async send<K extends CommandName>(name: K, data: CommandPayload<K>): Promise<AckFor<K>> {
    return (await this.raw(name, data)) as AckFor<K>;
  }
}

export async function harness(env: NodeJS.ProcessEnv = {}) {
  const clock = new FakeScheduler(0);
  const config = readConfig({
    PORT: "0",
    HOST: "127.0.0.1",
    LOG_LEVEL: "silent",
    NODE_ENV: "test",
    DOODLE_FAST_TIMERS: "1",
    ...env,
  });
  const server = await startServer({ clock, config });
  const url = `http://127.0.0.1:${server.port}`;
  const peers: Peer[] = [];
  async function connect(extraHeaders?: Record<string, string>) {
    const socket = io(url, { transports: ["websocket"], reconnection: false, forceNew: true, extraHeaders });
    const peer = new Peer(socket);
    peers.push(peer);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    return peer;
  }
  function success(ack: SessionAck | { ok: false; code: string }): SessionAck {
    if (!ack.ok) throw new Error(ack.code);
    return ack;
  }
  const create = async (peer: Peer, nickname = "Host") =>
    success(await peer.send("room:create", { v: PROTOCOL_VERSION, nickname }));
  const join = async (peer: Peer, roomCode: string, nickname: string, role?: "watcher" | "player") =>
    success(await peer.send("room:join", { v: PROTOCOL_VERSION, roomCode, nickname, role }));
  const resume = (
    peer: Peer,
    session: SessionAck,
    details: { bindingProof?: string; takeover?: boolean } = {},
  ) =>
    peer.send("session:resume", {
      v: PROTOCOL_VERSION,
      roomCode: session.roomCode,
      resumeToken: session.resumeToken,
      takeover: false,
      ...details,
    });
  const advance = (at: number) => clock.advance(at - clock.now());
  const until = <T>(read: () => T) => expect.poll(read, { timeout: 1700, interval: 5 });
  const phase = (peer: Peer, desired: RoomSnapshot["phase"]) =>
    until(() => peer.snapshot.phase).toBe(desired);
  const draw = async (peer: Peer, roundId: string, seq = 1) =>
    expect(await peer.send("canvas:mut", { roundId, seq, mut: point("dot" + seq) })).toEqual({ ok: true });
  const start = async (peer: Peer) => {
    expect(await peer.send("game:start", { revision: peer.snapshot.startPreview!.revision })).toEqual({
      ok: true,
    });
    await phase(peer, "wordVote");
    advance(peer.snapshot.deadlineAt!);
    await phase(peer, "drawing");
    advance(peer.snapshot.startsAt!);
    return peer.snapshot.roundId!;
  };
  return {
    clock,
    config,
    server,
    url,
    connect,
    create,
    join,
    resume,
    start,
    advance,
    until,
    phase,
    draw,
    async close() {
      for (const peer of peers) peer.socket.disconnect();
      await server.close();
    },
  };
}
