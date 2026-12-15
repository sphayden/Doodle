import { LIMITS } from "@doodle/protocol";
import type { GameSocket } from "./sessions";

export function trackSendBudget(socket: GameSocket) {
  const conn = socket.conn;
  let transport = conn.transport;
  let queued = 0;
  let inFlight = 0;
  let drainListener: (() => void) | undefined;
  let highWater = 0;
  let closing = false;

  const drain = () => {
    inFlight = 0;
    drainListener?.();
  };
  const flush = () => {
    inFlight += queued;
    queued = 0;
  };
  const packetCreate = (packet: { data?: unknown }) => {
    queued +=
      Buffer.byteLength(typeof packet.data === "string" ? packet.data : JSON.stringify(packet.data ?? "")) +
      8;
    highWater = Math.max(highWater, queued + inFlight);
    if (!closing && queued + inFlight > LIMITS.sendBudgetBytes) {
      closing = true;
      // Run after Engine.IO finishes adding the packet to its write buffer.
      queueMicrotask(() => conn.close(true));
    }
  };
  const upgrade = () => {
    transport.off("drain", drain);
    transport = conn.transport;
    transport.on("drain", drain);
    drain();
  };
  conn.on("packetCreate", packetCreate);
  conn.on("flush", flush);
  conn.on("upgrade", upgrade);
  transport.on("drain", drain);
  conn.once("close", () => {
    conn.off("packetCreate", packetCreate);
    conn.off("flush", flush);
    conn.off("upgrade", upgrade);
    transport.off("drain", drain);
    drainListener = undefined;
  });

  return {
    get highWater() {
      return highWater;
    },
    fits(size: number) {
      return !closing && queued + inFlight + size <= LIMITS.sendBudgetBytes - LIMITS.baselineChunkBytes;
    },
    onDrain(listener?: () => void) {
      drainListener = listener;
    },
  };
}
