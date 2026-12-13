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

export function navigate(path: string, state: { roomCode?: string } | null = null) {
  if (location.pathname === path) return;
  history.pushState(state, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function gameInProgress(snapshot: RoomSnapshot | null) {
  return !!snapshot && snapshot.phase !== "lobby" && snapshot.phase !== "gameOver";
}
