import type { LastGame, PeekAck, RoomSnapshot, SessionAck, Standing } from "@doodle/protocol";
import { useSyncExternalStore } from "react";

export type Exit =
  "full" | "locked" | "missing" | "kicked" | "closed" | "otherTab" | "takeover" | "updated" | "ended";

export function lastGameFromSnapshot({ view }: RoomSnapshot) {
  return view.phase === "lobby" ? (view.lastGame ?? null) : null;
}

export type RoomState = {
  code: string | null;
  connection: "idle" | "connecting" | "online" | "reconnecting" | "offline" | "syncing";
  lostAt: number | null;
  session: Pick<SessionAck, "roomCode" | "memberId"> | null;
  snapshot: RoomSnapshot | null;
  pensDown: RoomSnapshot | null;
  lastGame: LastGame | null;
  previousStandings: Standing[];
  latestStandings: Standing[];
  peek: PeekAck | null;
  pending: string | null;
  exit: Exit | null;
  toast: string | null;
};

export function initialRoom(code: string | null): RoomState {
  return {
    code,
    connection: "idle",
    lostAt: null,
    session: null,
    snapshot: null,
    pensDown: null,
    lastGame: null,
    previousStandings: [],
    latestStandings: [],
    peek: null,
    pending: null,
    exit: null,
    toast: null,
  };
}

const toastDurationMs = 4000;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
// While held (the connection card is covering the toast), the toast's 4 s clock does not run.
let toastHeld = false;
let state = initialRoom(null);
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function getRoom() {
  return state;
}

export function updateRoom(patch: Partial<RoomState>) {
  if (patch.connection !== undefined && patch.lostAt === undefined) {
    if (patch.connection === "online" || patch.connection === "idle") patch.lostAt = null;
    else if (state.connection === "online" && state.snapshot) patch.lostAt = performance.now();
  }
  if (patch.toast !== undefined) {
    clearTimeout(toastTimer);
    if (patch.toast && !toastHeld) startToastTimer();
  }
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function startToastTimer() {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => updateRoom({ toast: null }), toastDurationMs);
}

/** Pause the toast while something hides it; on release a pending toast gets its full time again. */
export function holdToast(held: boolean) {
  if (held === toastHeld) return;
  toastHeld = held;
  if (held) clearTimeout(toastTimer);
  else if (state.toast) startToastTimer();
}

export function useRoom<T>(select: (state: RoomState) => T): T {
  return useSyncExternalStore(subscribe, () => select(getRoom()));
}
