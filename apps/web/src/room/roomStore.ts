import type { LastGame, PeekAck, RoomSnapshot, SessionAck, Standing } from "@doodle/protocol";
import { useMemo, useSyncExternalStore } from "react";

export type Exit = "full" | "locked" | "missing" | "kicked" | "closed" | "otherTab" | "takeover" | "updated";
type RoomState = {
  code: string | null;
  connection: "idle" | "connecting" | "online" | "reconnecting" | "offline" | "syncing";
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
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function selectorSnapshot<T>(select: (state: RoomState) => T, isEqual: (a: T, b: T) => boolean) {
  let cached: { value: T } | undefined;
  return () => {
    const value = select(getRoom());
    if (!cached || !isEqual(cached.value, value)) cached = { value };
    return cached.value;
  };
}

export function useRoom<T>(select: (state: RoomState) => T, isEqual = Object.is): T {
  const getSelection = useMemo(() => selectorSnapshot(select, isEqual), [select, isEqual]);
  return useSyncExternalStore(subscribe, getSelection);
}
