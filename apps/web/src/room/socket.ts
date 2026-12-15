import { PROTOCOL_VERSION } from "@doodle/protocol";
import type {
  AckFor,
  ClientToServerEvents,
  CommandName,
  CommandPayload,
  ErrorCode,
  RoomSnapshot,
  ServerToClientEvents,
  SessionAck,
} from "@doodle/protocol";
import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { observeClock } from "../clock";
import {
  galleryCanvas,
  installBaseline,
  invalidateGallery,
  liveCanvas,
  resetGallery,
  resetLive,
} from "../canvas/canvasStore";
import { drawingOutbox } from "./outbox";
import { beforeNavigate, gameInProgress, navigate, roomCode } from "../route";
import { getRoom, initialRoom, lastGameFromSnapshot, updateRoom } from "./roomStore";
import type { Exit } from "./roomStore";
import { clearCredentials, loadCredentials, saveProof, saveSession } from "./session";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
const makeSocket = (): Client => io({ autoConnect: false, reconnectionAttempts: 8 });
let socket: Client;
let credentials: ReturnType<typeof loadCredentials> = null;
let initialized = false;

const exits: Partial<Record<ErrorCode | "NETWORK" | "BUSY", Exit>> = {
  ROOM_FULL: "full",
  ROOM_LOCKED: "locked",
  ROOM_NOT_FOUND: "missing",
  SEAT_IN_USE: "takeover",
  VERSION_MISMATCH: "updated",
};

export function errorText(code: ErrorCode | "NETWORK" | "BUSY") {
  const messages: Partial<Record<typeof code, string>> = {
    NETWORK: "Connection lost. Try again once you’re connected.",
    BUSY: "An action is already in progress.",
    WORD_POOL_TOO_SMALL: "Choose more categories or add at least four different words.",
    NOT_ENOUGH_PLAYERS: "At least two players are needed to start.",
    CONFIRM_REQUIRED: "The room changed. Check the current settings and try again.",
    RATE_LIMITED: "Too many requests. Try again in a moment.",
    NICKNAME_BLOCKED: "Choose a different nickname.",
    WRONG_PHASE: "This action is unavailable in the current phase.",
  };
  return messages[code] ?? "That action couldn’t be completed. Try again.";
}

export function send<K extends CommandName>(
  event: K,
  payload: CommandPayload<K>,
): Promise<AckFor<K> | { ok: false; code: "NETWORK" }> {
  if (!socket?.connected) return Promise.resolve({ ok: false, code: "NETWORK" });
  // Socket.IO's timeout overload erases the relationship between this generic event and its ack.
  const emit = socket.timeout(5000).emitWithAck.bind(socket) as (
    name: K,
    data: CommandPayload<K>,
  ) => Promise<AckFor<K>>;
  return emit(event, payload).catch(() => ({ ok: false, code: "NETWORK" }));
}

export async function roomAction<K extends CommandName>(event: K, payload: CommandPayload<K>) {
  if (getRoom().pending) return { ok: false, code: "BUSY" } as const;
  const client = socket;
  updateRoom({ pending: event });
  const ack = await send(event, payload);
  if (socket === client) updateRoom({ pending: null });
  return ack;
}

function snapshot(value: RoomSnapshot, sent?: number) {
  const state = getRoom();
  const previous = state.snapshot;
  if (previous && value.revision < previous.revision) return;
  if (previous?.roundId !== value.roundId) resetLive();
  const newGame = previous?.gameId !== value.gameId;
  if (newGame) resetGallery();
  const standings =
    value.view.phase === "results"
      ? {
          latestStandings: value.view.standings,
          previousStandings: newGame
            ? []
            : previous?.phase === "results" && previous.roundId === value.roundId
              ? state.previousStandings
              : state.latestStandings,
        }
      : newGame
        ? { latestStandings: [], previousStandings: [] }
        : {};
  const lastGame = lastGameFromSnapshot(value);
  observeClock(value.serverNow, sent);
  drawingOutbox.update(value);
  if (
    previous?.phase === "drawing" &&
    previous.roundId === value.roundId &&
    (value.phase === "judging" || value.phase === "results")
  ) {
    const remaining = (value.deadlineAt ?? Infinity) - value.serverNow;
    if (
      remaining < 2000 &&
      (value.phase === "results" ||
        (value.view.phase === "judging" && value.view.effectiveMode === "players"))
    ) {
      updateRoom({ ...standings, snapshot: value, pensDown: null, lastGame });
      return;
    }
    updateRoom({ ...standings, snapshot: value, pensDown: previous, lastGame });
    setTimeout(() => {
      if (getRoom().pensDown === previous) updateRoom({ pensDown: null });
    }, 850);
  } else {
    const pensDown = getRoom().pensDown;
    const briefResults = value.phase === "results" && (value.deadlineAt ?? Infinity) - value.serverNow < 2000;
    updateRoom({
      ...standings,
      lastGame,
      snapshot: value,
      pensDown: !briefResults && pensDown?.roundId === value.roundId ? pensDown : null,
    });
  }
}

function install(ack: SessionAck, sent: number, mode: "resume" | "fresh") {
  const { session } = getRoom();
  const continuing =
    mode === "resume" && session?.roomCode === ack.roomCode && session.memberId === ack.memberId;
  credentials = { token: ack.resumeToken, proof: ack.bindingProof };
  saveSession(ack.roomCode, ack.nickname, ack.resumeToken);
  snapshot(ack.snapshot, sent);
  resetLive();
  drawingOutbox.bind(
    (payload) => send("canvas:mut", payload),
    ack.ownCanvas?.strokes ?? [],
    ack.ownCanvas?.throughSeq ?? 0,
  );
  updateRoom({
    code: ack.roomCode,
    session: { roomCode: ack.roomCode, memberId: ack.memberId },
    connection: "online",
    exit: null,
    // Omit toast on reconnect so the store keeps its existing timer or hold.
    ...(continuing ? {} : { toast: null }),
    peek: null,
    pending: null,
  });
  navigate(`/r/${ack.roomCode}`);
}

function finish(exit: Exit, retainToken = false) {
  const { code } = getRoom();
  if (code && !retainToken) clearCredentials(code);
  if (!retainToken) credentials = null;
  else if (credentials) {
    credentials = { token: credentials.token, proof: null };
    if (code) saveProof(code, null);
  }
  resetLive();
  resetGallery();
  drawingOutbox.disconnect();
  drawingOutbox.reset();
  updateRoom({
    exit,
    connection: "idle",
    snapshot: null,
    pensDown: null,
    session: null,
    pending: null,
    lastGame: null,
  });
  socket.disconnect();
}

async function enter(client: Client, takeover = false) {
  const { code } = getRoom();
  if (!code) {
    updateRoom({ connection: "online" });
    return;
  }
  updateRoom({ connection: "syncing", exit: null });
  if (credentials) {
    const sent = performance.now();
    const ack = await send("session:resume", {
      v: PROTOCOL_VERSION,
      roomCode: code,
      resumeToken: credentials.token,
      takeover,
      ...(credentials.proof ? { bindingProof: credentials.proof } : {}),
    });
    if (client !== socket || !client.connected) return;
    if (ack.ok) {
      install(ack, sent, "resume");
      return;
    }
    if (ack.code === "INVALID_TOKEN" || ack.code === "ROOM_NOT_FOUND") {
      clearCredentials(code);
      credentials = null;
      updateRoom({ session: null, snapshot: null });
      // A stored token that no longer resumes (server restart, room reaped, or seat gone)
      // means this game is over for this tab. Don't peek the dead code: every reloading tab
      // in a NAT party would spend a wrong-code miss and could lock out joins of a new room.
      finish("ended");
      return;
    } else {
      const exit = exits[ack.code];
      if (exit) finish(exit, exit === "takeover");
      else updateRoom({ connection: "offline", toast: errorText(ack.code) });
      return;
    }
  }
  const ack = await send("room:peek", { roomCode: code });
  if (client !== socket || !client.connected) return;
  if (ack.ok) {
    updateRoom({
      connection: "online",
      peek: ack,
      exit: !ack.exists ? "missing" : ack.full ? "full" : ack.locked ? "locked" : null,
    });
  } else {
    updateRoom({ connection: "offline", toast: errorText(ack.code) });
  }
}

function open(code: string | null) {
  const old = socket;
  const client = makeSocket();
  socket = client;
  old?.disconnect();
  credentials = code ? loadCredentials(code) : null;
  resetLive();
  resetGallery();
  drawingOutbox.disconnect();
  drawingOutbox.reset();
  updateRoom({ ...initialRoom(code), connection: "connecting" });
  client.on("connect", () => {
    void enter(client);
  });
  client.on("disconnect", (reason) => {
    if (client !== socket || getRoom().exit) return;
    drawingOutbox.disconnect();
    invalidateGallery();
    updateRoom({ connection: reason === "io server disconnect" ? "offline" : "reconnecting", pending: null });
  });
  client.on("connect_error", () => {
    if (client === socket && !getRoom().exit) updateRoom({ connection: "offline" });
  });
  client.io.on("reconnect_failed", () => {
    if (client === socket && !getRoom().exit) updateRoom({ connection: "offline" });
  });
  client.on("room:snapshot", (value) => {
    if (client === socket && getRoom().session?.roomCode === value.roomCode) snapshot(value);
  });
  drawingOutbox.onFailure = (code) => {
    if (code === "NETWORK" || code === "OUT_OF_SEQUENCE") {
      // The next resume supplies the authoritative cursor if an acknowledgement was lost.
      client.disconnect();
      client.connect();
    } else updateRoom({ toast: errorText(code) });
  };
  const liveEventAllowed = (roundId: string) => {
    const { snapshot, connection } = getRoom();
    return (
      client === socket &&
      connection === "online" &&
      snapshot?.phase === "drawing" &&
      snapshot.roundId === roundId &&
      snapshot.you.canSeeLive
    );
  };
  client.on("canvas:baseline", (event) => {
    if (liveEventAllowed(event.roundId)) installBaseline(event);
  });
  client.on("canvas:frame", ({ roundId, items }) => {
    if (!liveEventAllowed(roundId)) return;
    const gaps = items.filter(({ canvasId, seq, mut }) => liveCanvas(canvasId).append(seq, mut));
    if (gaps.length) void send("canvas:sync", { roundId, canvasIds: gaps.map(({ canvasId }) => canvasId) });
  });
  client.on("gallery:entry", (event) => {
    const { snapshot } = getRoom();
    if (client !== socket || !snapshot || snapshot.gameId !== event.gameId) return;
    const { view } = snapshot;
    const listed =
      view.phase === "gameOver"
        ? view.roundsSummary
            .find((round) => round.roundId === event.roundId && round.roundNumber === event.roundNumber)
            ?.entries.some((entry) => entry.entryId === event.entryId)
        : snapshot.roundId === event.roundId &&
          snapshot.roundNumber === event.roundNumber &&
          (view.phase === "judging"
            ? view.entryIds.includes(event.entryId)
            : view.phase === "results" && view.entries.some((entry) => entry.entryId === event.entryId));
    if (!listed) return;
    const store = galleryCanvas(event.entryId);
    if (store.pending) store.chunk(event);
    else if (event.blurred && !store.blurred) store.hide(true);
  });
  client.on("room:notice", ({ kind, nickname, memberId }) => {
    if (client !== socket || !getRoom().session) return;
    if (kind === "host_changed") updateRoom({ toast: `${nickname} is now the host.` });
    if (kind === "role_changed" && getRoom().session?.memberId === memberId)
      updateRoom({ toast: "Your drawing role was updated." });
  });
  client.on("canvas:hidden", (event) => {
    const { snapshot } = getRoom();
    if (
      "entryId" in event &&
      client === socket &&
      snapshot?.gameId &&
      (snapshot.roundId === event.roundId ||
        (snapshot.view.phase === "gameOver" &&
          snapshot.view.roundsSummary.some((round) => round.roundId === event.roundId)))
    ) {
      galleryCanvas(event.entryId).hide(event.phase === "postscore");
    }
    if ("canvasId" in event && liveEventAllowed(event.roundId)) liveCanvas(event.canvasId).hide(false);
  });
  const terminal =
    (exit: Exit) =>
    ({ roomCode }: { roomCode: string }) => {
      if (client === socket && getRoom().code === roomCode) finish(exit, exit === "otherTab");
    };
  client.on("room:kicked", terminal("kicked"));
  client.on("room:closed", terminal("closed"));
  client.on("session:replaced", terminal("otherTab"));
  client.on("server:error", ({ code }) => {
    if (client !== socket) return;
    if (code === "VERSION_MISMATCH") finish("updated");
    else updateRoom({ toast: errorText(code) });
  });
  client.connect();
}

export function initRoomClient() {
  if (initialized) return;
  initialized = true;
  const mayLeave = () => !gameInProgress(getRoom().snapshot) || window.confirm("Leave the game?");
  const route = (event?: PopStateEvent) => {
    const code = roomCode(location.pathname);
    const current = getRoom();
    if (socket && current.code === code) return;
    if (event?.isTrusted && !mayLeave()) {
      history.pushState(null, "", `/r/${current.code}`);
      return;
    }
    open(code);
  };
  window.addEventListener(beforeNavigate, (event) => {
    if (!mayLeave()) event.preventDefault();
  });
  window.addEventListener("popstate", route);
  window.addEventListener("pagehide", () => {
    const { code, session } = getRoom();
    if (code && session && credentials?.proof) saveProof(code, credentials.proof);
  });
  window.addEventListener("pageshow", (event) => {
    // A page restored from the back-forward cache is still the same client.
    const { code, session } = getRoom();
    if (event.persisted && code && session) saveProof(code, null);
  });
  route();
}

export function retry(takeover = false) {
  const client = socket;
  if (client.connected) {
    void enter(client, takeover);
  } else if (takeover) {
    updateRoom({ connection: "connecting", exit: null });
    client.off("connect");
    client.once("connect", () => {
      client.on("connect", () => {
        void enter(client);
      });
      void enter(client, true);
    });
    client.connect();
  } else {
    // Keep an active tab's in-memory proof across a manual retry.
    updateRoom({ connection: "connecting", exit: null });
    client.connect();
  }
}

export async function joinRoom(nickname: string, code?: string, watching = false) {
  const client = socket;
  const sent = performance.now();
  const ack = code
    ? await roomAction("room:join", {
        v: PROTOCOL_VERSION,
        roomCode: code,
        nickname,
        role: watching ? "watcher" : "player",
      })
    : await roomAction("room:create", { v: PROTOCOL_VERSION, nickname });
  if (client !== socket) return;
  if (ack.ok) install(ack, sent, "fresh");
  else {
    const exit = exits[ack.code];
    if (exit) updateRoom({ exit });
    else updateRoom({ toast: errorText(ack.code) });
  }
}

export async function leaveRoom() {
  const client = socket;
  const { code } = getRoom();
  if (getRoom().session) await roomAction("room:leave", {});
  if (client !== socket) return;
  if (code) clearCredentials(code);
  navigate("/");
}
