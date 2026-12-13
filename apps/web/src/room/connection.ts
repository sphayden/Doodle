import { TIMERS } from "@doodle/protocol";
import type { RoomState } from "./roomStore";

export function bannerState(connection: RoomState["connection"], lostAt: number, now: number) {
  if (connection === "online" || connection === "idle" || now - lostAt < TIMERS.silentReconnectMs)
    return null;
  if (connection === "offline" || connection === "syncing") return connection;
  return "reconnecting";
}
