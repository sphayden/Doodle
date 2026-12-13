import type { PeekAck, RoomSnapshot, SessionAck, Standing } from "@doodle/protocol";
import { useMemo, useSyncExternalStore } from "react";

export type Exit = "full" | "locked" | "missing" | "kicked" | "closed" | "otherTab" | "takeover" | "updated";
type GameOverView = Extract<RoomSnapshot["view"], { phase: "gameOver" }>;
type LastGame = Pick<GameOverView, "standings" | "endedEarly" | "noWinner"> & { roundsPlayed: number };
type LobbyView = Extract<RoomSnapshot["view"], { phase: "lobby" }> & { lastGame?: LastGame };

export function lastGameFromSnapshot({ view }: RoomSnapshot) {
  // The lobby summary arrives with the protocol-first changes from run A.
  return view.phase === "lobby" ? ((view as LobbyView).lastGame ?? null) : null;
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
    if (patch.toast) toastTimer = setTimeout(() => updateRoom({ toast: null }), toastDurationMs);
  }
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useRoom<T>(select: (state: RoomState) => T, isEqual = Object.is): T {
  const getSelection = useMemo(() => {
    let cached: { value: T } | undefined;
    return () => {
      const value = select(getRoom());
      if (!cached || !isEqual(cached.value, value)) cached = { value };
      return cached.value;
    };
  }, [select, isEqual]);
  return useSyncExternalStore(subscribe, getSelection);
}
