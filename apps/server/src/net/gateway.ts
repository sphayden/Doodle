import { isIP } from "node:net";
import {
  COMMAND_NAMES,
  PROTOCOL_VERSION,
  RATE_LIMITS,
  RoomCodeSchema,
  commandSchemas,
} from "@doodle/protocol";
import type {
  AckError,
  RateLimitConfig,
  CommandName,
  ParsedCommand,
  ServerToClientEvents,
  ClientToServerEvents,
} from "@doodle/protocol";
import type { Server } from "socket.io";
import type { Action } from "../core/machine";
import type { Scheduler } from "../core/scheduler";
import { errorDetails } from "../log";
import type { Logger } from "../log";
import type { Registry } from "../room/registry";
import { ipKey } from "./ipKey";
import { KeyedRateLimiter, TokenBucket } from "./rateLimit";
import { trackSendBudget } from "./sendBudget";
import type { GameSocket } from "./sessions";

const known = new Set<string>(COMMAND_NAMES);
const limited = { ok: false, code: "RATE_LIMITED" } as const;
const invalid = { ok: false, code: "INVALID_PAYLOAD" } as const;

function ip(socket: GameSocket, hops: number): string {
  const forwarded = socket.handshake.headers["x-forwarded-for"];
  if (!hops || typeof forwarded !== "string") return socket.handshake.address;
  const chain = forwarded.split(",").map((address) => address.trim());
  const address = chain.at(-hops);
  return address && isIP(address) ? address : socket.handshake.address;
}

export function gateway(
  io: Server<ClientToServerEvents, ServerToClientEvents, Record<never, never>, GameSocket["data"]>,
  rooms: Registry,
  clock: Scheduler,
  trustProxy: number,
  log: Logger,
  limits: RateLimitConfig = RATE_LIMITS,
) {
  const now = () => clock.now();
  const creates = new KeyedRateLimiter(limits.createPerIp.capacity, limits.createPerIp.refillPerSec, now);
  const peeks = new KeyedRateLimiter(limits.peekPerIp.capacity, limits.peekPerIp.refillPerSec, now);
  const misses = new KeyedRateLimiter(limits.missPerIp.capacity, limits.missPerIp.refillPerSec, now);
  io.on("connection", (socket) => {
    socket.data.sendBudget = trackSendBudget(socket);
    const clientIp = ip(socket, trustProxy);
    const limiterKey = ipKey(clientIp);
    const general = new TokenBucket(limits.general.capacity, limits.general.refillPerSec, now);
    const strokes = new TokenBucket(limits.strokes.capacity, limits.strokes.refillPerSec, now);
    socket.onAny((name: string, ...args: unknown[]) => {
      const last = args.at(-1);
      const ack = typeof last === "function" ? (args.pop(), last) : undefined;
      const respond = (value: { ok: true } | AckError) => {
        if (ack) ack(value);
        else if (!value.ok) {
          const { ok: _ok, ...error } = value as AckError;
          socket.emit("server:error", error);
        }
      };
      const roomCode = socket.data.binding?.roomCode;
      try {
        if (name === "canvas:mut") {
          const raw = args[0] as { mut?: { points?: unknown[] } } | null | undefined;
          const length = Array.isArray(raw?.mut?.points) ? raw.mut.points.length : 0;
          if (!strokes.take(1 + length / 32)) {
            respond(limited);
            return;
          }
        } else if (!general.take()) {
          respond(limited);
          return;
        }
        if (!known.has(name)) {
          log.debug("Unknown socket event", { ip: clientIp });
          respond(invalid);
          return;
        }
        const command = name as CommandName;
        // Peek and join reveal whether a code exists. Resume does not (a missing room and a wrong
        // token both answer INVALID_TOKEN), so reconnects never spend or wait on the miss budget.
        const looksUpCode = command === "room:peek" || command === "room:join";
        if (
          (command === "room:create" && args.length === 1 && !creates.take(limiterKey)) ||
          (command === "room:peek" && !peeks.take(limiterKey)) ||
          (looksUpCode && !misses.hasToken(limiterKey))
        ) {
          respond(limited);
          return;
        }
        const parsed = args.length === 1 ? commandSchemas[command].safeParse(args[0]) : undefined;
        if (!parsed?.success) {
          const payload = args[0] as { roomCode?: unknown } | null | undefined;
          const malformedCode = looksUpCode && !RoomCodeSchema.safeParse(payload?.roomCode).success;
          respond(malformedCode && !misses.take(limiterKey) ? limited : invalid);
          return;
        }
        const data = parsed.data;
        if ("v" in data && data.v !== PROTOCOL_VERSION) {
          respond({ ok: false, code: "VERSION_MISMATCH" } satisfies AckError);
          return;
        }
        if (command === "room:peek") {
          const peek = rooms.peek((data as ParsedCommand<"room:peek">).roomCode);
          respond(!peek.exists && !misses.take(limiterKey) ? limited : peek);
        } else if (command === "room:create" || command === "room:join" || command === "session:resume") {
          if (socket.data.binding) {
            respond({ ok: false, code: "ALREADY_IN_ROOM" } satisfies AckError);
            return;
          }
          if (command === "room:create") {
            const room = rooms.create();
            if (!room) {
              respond({ ok: false, code: "LIMIT_EXCEEDED" } satisfies AckError);
              return;
            }
            room.join(
              socket,
              (data as ParsedCommand<"room:create">).nickname,
              "player",
              respond,
              "room:create",
            );
          } else if (command === "room:join") {
            const join = data as ParsedCommand<"room:join">;
            const room = rooms.rooms.get(join.roomCode);
            if (!room) {
              respond(
                misses.take(limiterKey)
                  ? ({ ok: false, code: "ROOM_NOT_FOUND" } satisfies AckError)
                  : limited,
              );
              return;
            }
            room.join(socket, join.nickname, join.role ?? "player", respond);
          } else {
            const resume = data as ParsedCommand<"session:resume">;
            const room = rooms.rooms.get(resume.roomCode);
            if (!room) {
              respond({ ok: false, code: "INVALID_TOKEN" } satisfies AckError);
              return;
            }
            room.resume(socket, resume, respond);
          }
        } else {
          const binding = socket.data.binding;
          const room = binding && rooms.rooms.get(binding.roomCode);
          if (!room) {
            respond({ ok: false, code: "NOT_IN_ROOM" } satisfies AckError);
            return;
          }
          room.dispatch(socket, { name: command, data } as Action, respond);
        }
      } catch (error) {
        log.error("Socket handler failed", {
          ...errorDetails(error),
          command: known.has(name) ? name : "unknown",
          roomCode,
        });
        respond({ ok: false, code: "INTERNAL" } satisfies AckError);
      }
    });
    socket.on("disconnect", () => {
      const binding = socket.data.binding;
      try {
        if (binding) rooms.rooms.get(binding.roomCode)?.disconnect(socket);
      } catch (error) {
        log.error("Disconnect handler failed", {
          ...errorDetails(error),
          command: "disconnect",
          roomCode: binding?.roomCode,
        });
      }
    });
  });
}
