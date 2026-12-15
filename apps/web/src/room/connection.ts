import { TIMERS } from "@doodle/protocol";
import type { RoomState } from "./roomStore";

export function bannerState(connection: RoomState["connection"], lostAt: number, now: number) {
  if (connection === "online" || connection === "idle" || now - lostAt < TIMERS.silentReconnectMs)
    return null;
  if (connection === "offline" || connection === "syncing") return connection;
  return "reconnecting";
}

/** The toast is held only while the card is actually showing and the layout hides the toast under it. */
export function cardHoldsToast(banner: ReturnType<typeof bannerState>, layoutHidesToast: boolean) {
  return banner !== null && layoutHidesToast;
}
