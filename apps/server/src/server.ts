import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { Server } from "socket.io";
import { LIMITS } from "@doodle/protocol";
import type { ClientToServerEvents, ServerToClientEvents } from "@doodle/protocol";
import { readConfig } from "./config";
import type { Config } from "./config";
import { createRealScheduler } from "./core/scheduler";
import type { Scheduler } from "./core/scheduler";
import { httpHandler } from "./http";
import { MockJudge } from "./judge/mock";
import type { JudgeProvider } from "./judge/provider";
import { createLogger } from "./log";
import { gateway } from "./net/gateway";
import type { GameSocket } from "./net/sessions";
import { Registry } from "./room/registry";

export async function startServer(
  options: { config?: Config; clock?: Scheduler; provider?: JudgeProvider } = {},
) {
  const config = options.config ?? readConfig();
  const clock = options.clock ?? createRealScheduler();
  const provider = options.provider ?? new MockJudge(clock, config.mock);
  const logger = createLogger(config.logLevel);
  const registry = new Registry(
    clock,
    provider,
    config.timers,
    config.frameInterval,
    config.maxRooms,
    logger,
  );
  const http = createServer(httpHandler(config.webDist, () => registry.rooms.size));
  const allowed = (request: IncomingMessage): boolean => {
    const origin = request.headers.origin;
    // Non-browser clients may omit Origin and still go through gateway validation.
    if (!origin || config.origins.has(origin)) return true;
    const protocol = config.trustProxy
      ? (request.headers["x-forwarded-proto"]?.toString().split(",").at(-config.trustProxy)?.trim() ?? "http")
      : "http";
    return origin === `${protocol}://${request.headers.host}`;
  };
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<never, never>, GameSocket["data"]>(
    http,
    {
      maxHttpBufferSize: LIMITS.maxPayloadBytes,
      allowRequest: (request, callback) => callback(null, allowed(request)),
      cors: {
        origin: (origin, callback) => callback(null, !!origin && config.origins.has(origin)),
      },
    },
  );
  gateway(io, registry, clock, config.trustProxy, logger, config.rateLimits);
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(config.port, config.host, () => {
      http.off("error", reject);
      resolve();
    });
  });
  const address = http.address();
  if (typeof address !== "object" || !address) throw new Error("Expected a TCP listener");
  logger.info("Doodle is listening", { port: address.port });
  let closing: Promise<void> | undefined;
  return {
    http,
    io,
    registry,
    port: address.port,
    close() {
      if (!closing) {
        registry.close();
        closing = new Promise<void>((resolve, reject) => {
          void io.close((error) => (error ? reject(error) : resolve()));
        });
        http.closeIdleConnections();
      }
      return closing;
    },
  };
}
