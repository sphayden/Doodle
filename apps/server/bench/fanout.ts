import { mkdir, writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { PROTOCOL_VERSION } from "@doodle/protocol";
import type { Point, SessionAck } from "@doodle/protocol";
import { readConfig } from "../src/config";
import { startServer } from "../src/server";

const durationMs = Number(process.env.DOODLE_BENCH_DURATION_MS ?? 60_000);
const repeats = Number(process.env.DOODLE_BENCH_REPEATS ?? 5);
const intervals = (process.env.DOODLE_BENCH_INTERVALS ?? "250,200,150,100").split(",").map(Number);
if (![durationMs, repeats, ...intervals].every((n) => Number.isSafeInteger(n) && n > 0))
  throw new Error("Invalid benchmark settings");

function send<T extends { ok: boolean; code?: string }>(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<T> {
  return new Promise((resolve, reject) =>
    socket.timeout(2000).emit(event, payload, (error: Error | null, result: T) => {
      if (error || !result?.ok) reject(error ?? new Error(result?.code));
      else resolve(result);
    }),
  );
}

async function run(interval: number) {
  const config = readConfig({
    PORT: "0",
    HOST: "127.0.0.1",
    LOG_LEVEL: "silent",
    DOODLE_WORD_VOTE_MS: "50",
    DOODLE_REVEAL_MS: "50",
    DOODLE_DRAWING_MS: String(durationMs + 10_000),
    DOODLE_FRAME_INTERVAL_MS: String(interval),
  });
  const server = await startServer({ config });
  const clients = Array.from({ length: 16 }, () =>
    io(`http://127.0.0.1:${server.port}`, {
      transports: ["websocket"],
      autoConnect: false,
      forceNew: true,
      reconnection: false,
    }),
  );
  let wireBytes = 0;
  let messages = 0;
  const times: number[] = [];
  const generated = new Map<string, Map<number, number[]>>();
  let measuring = false;
  try {
    await Promise.all(
      clients.map(
        (socket) =>
          new Promise<void>((resolve, reject) => {
            socket.once("connect", resolve);
            socket.once("connect_error", reject);
            socket.connect();
          }),
      ),
    );
    for (const socket of clients) {
      const count = (packet: { type: string; data?: unknown }) => {
        if (!measuring || packet.type !== "message" || typeof packet.data !== "string") return;
        wireBytes += Buffer.byteLength(packet.data) + 1;
        messages++;
      };
      socket.io.engine.on("packet", count);
      socket.io.engine.on("packetCreate", count);
      socket.on("canvas:frame", (frame: { items: { canvasId: string; seq: number }[] }) => {
        const now = performance.now();
        for (const item of frame.items)
          for (const timestamp of generated.get(item.canvasId)?.get(item.seq) ?? []) {
            times.push(now - timestamp);
          }
      });
    }
    const host = clients[0]!;
    const first = await send<SessionAck>(host, "room:create", { v: PROTOCOL_VERSION, nickname: "Host" });
    const sessions = [first];
    for (let i = 1; i < clients.length; i++) {
      sessions.push(
        await send<SessionAck>(clients[i]!, "room:join", {
          v: PROTOCOL_VERSION,
          roomCode: first.roomCode,
          nickname: "User " + i,
          role: i < 8 ? "player" : "watcher",
        }),
      );
    }
    const room = server.registry.rooms.get(first.roomCode)!;
    const drawing = new Promise<{ roundId: string; startsAt: number }>((resolve) => {
      host.on("room:snapshot", (snapshot) => {
        if (snapshot.phase === "drawing") resolve(snapshot);
      });
    });
    await send(host, "game:start", { revision: room.state.previewRevision });
    const { roundId, startsAt } = await drawing;
    const ids = sessions.slice(0, 8).map((session) => session.memberId);
    await Promise.all(
      clients.slice(8).map((socket) => send(socket, "canvas:view", { roundId, canvasIds: ids })),
    );
    await delay(Math.max(0, startsAt - Date.now()));
    const samples = ids.map((id) => {
      const map = new Map<number, number[]>();
      generated.set(id, map);
      return { map, points: [] as Point[], times: [] as number[], sequence: 0, stroke: 0, consumed: 0 };
    });
    const cpuStart = process.cpuUsage();
    const start = performance.now();
    let pointsGenerated = 0;
    let pointsSent = 0;
    let commandErrors = 0;
    let pendingAcks = 0;
    const capture = () => {
      const elapsed = Math.min(durationMs, performance.now() - start);
      const expected = Math.floor((elapsed * 60) / 1000);
      while (pointsGenerated < expected) {
        const index = pointsGenerated++;
        for (const sample of samples) {
          sample.points.push([((index * 37) % 1000) / 1000, ((index * 43) % 1000) / 1000]);
          sample.times.push(start + ((index + 1) * 1000) / 60);
        }
      }
    };
    const outbox = () => {
      capture();
      for (const [i, sample] of samples.entries()) {
        while (sample.points.length) {
          const count = Math.min(sample.points.length, 120 - sample.consumed);
          const points = sample.points.splice(0, count);
          sample.map.set(++sample.sequence, sample.times.splice(0, count));
          sample.consumed += count;
          const done = sample.consumed === 120;
          pointsSent += count;
          pendingAcks++;
          clients[i]!.emit(
            "canvas:mut",
            {
              roundId,
              seq: sample.sequence,
              mut: {
                kind: "points",
                strokeId: "s" + sample.stroke,
                tool: "pen",
                colorId: "ink",
                sizeId: 1,
                points,
                done,
              },
            },
            (result: { ok: boolean }) => {
              pendingAcks--;
              if (!result?.ok) commandErrors++;
            },
          );
          if (done) {
            sample.stroke++;
            sample.consumed = 0;
          }
        }
      }
    };
    measuring = true;
    const timer = setInterval(outbox, 50);
    await delay(durationMs);
    clearInterval(timer);
    outbox();
    await delay(interval * 2 + 100);
    measuring = false;
    const cpu = process.cpuUsage(cpuStart);
    if (!times.length || commandErrors || pendingAcks || times.length !== pointsSent * 8) {
      throw new Error(
        `Incomplete trial: ${times.length}/${pointsSent * 8} receipts, ${commandErrors} errors, ${pendingAcks} pending`,
      );
    }
    times.sort((a, b) => a - b);
    return {
      interval,
      durationMs,
      pointsSent,
      receipts: times.length,
      wireBytes,
      messages,
      cpu,
      p50Ms: times[Math.floor(times.length * 0.5)],
      p95Ms: times[Math.floor(times.length * 0.95)],
      maxMs: times.at(-1),
      highWater: room.fanout.highWater,
    };
  } finally {
    for (const client of clients) client.disconnect();
    await server.close();
  }
}

const trials = [];
const reportDirectory = new URL("../../../test-results/", import.meta.url);
await mkdir(reportDirectory, { recursive: true });
for (const interval of intervals) {
  for (let repeat = 1; repeat <= repeats; repeat++) {
    const trial = { repeat, ...(await run(interval)) };
    trials.push(trial);
    console.log(JSON.stringify(trial));
    await writeFile(new URL("fanout.json", reportDirectory), JSON.stringify(trials, null, 2) + "\n");
  }
}
