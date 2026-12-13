import { RoomCodeSchema } from "@doodle/protocol";
import type { RoomSnapshot } from "@doodle/protocol";

export function roomCode(path: string) {
  const match = /^\/r\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  const parsed = RoomCodeSchema.safeParse(match[1]);
  return parsed.success ? parsed.data : null;
}

export function inviteUrl(origin: string, code: string) {
  return new URL(`/r/${code}`, origin).href;
}

export const beforeNavigate = "doodle:before-navigate";

export function navigate(path: string, state: { roomCode?: string } | null = null) {
  if (location.pathname === path || !window.dispatchEvent(new Event(beforeNavigate, { cancelable: true })))
    return;
  history.pushState(state, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function gameInProgress(snapshot: RoomSnapshot | null) {
  return !!snapshot && snapshot.phase !== "lobby" && snapshot.phase !== "gameOver";
}
