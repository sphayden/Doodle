import { useState } from "react";
import { LIMITS, NicknameSchema, RoomCodeSchema, ROOM_CODE_LENGTH, ROOM_CAP } from "@doodle/protocol";
import { navigate } from "../route";
import { rememberedNickname, lastRoomCode } from "../room/session";
import { joinRoom, retry } from "../room/socket";
import { updateRoom, useRoom } from "../room/roomStore";
import type { Exit } from "../room/roomStore";
import { ids } from "../testids";

export function Entry({ code }: { code: string | null }) {
  const { connection, peek, pending, toast } = useRoom((state) => state);
  const [nickname, setNickname] = useState(rememberedNickname);
  const [draftCode, setCode] = useState(() => String(history.state?.roomCode ?? ""));
  const [error, setError] = useState("");
  const hint = RoomCodeSchema.safeParse(lastRoomCode());
  const watching = !!peek?.phase && peek.phase !== "lobby";
  const ready = connection === "online" && (!code || peek?.exists);

  function submit() {
    if (!ready || pending) return;
    const name = NicknameSchema.safeParse(nickname);
    if (!name.success) {
      setError(`Enter a nickname up to ${LIMITS.nicknameMax} characters.`);
      return;
    }
    setError("");
    updateRoom({ toast: null });
    void joinRoom(name.data, code ?? undefined);
  }

  function goToCode() {
    const result = RoomCodeSchema.safeParse(draftCode);
    if (!result.success) {
      setError(`Enter a valid ${ROOM_CODE_LENGTH}-character room code.`);
      return;
    }
    // Keep the draft name when going from the landing form to an invite.
    navigate(`/r/${result.data}`);
    setError("");
  }

  return (
    <section className="entry" data-testid={code ? ids.joinGate : ids.landing}>
      <div className="entry-intro">
        {code ? (
          <>
            <p className="label">Room code</p>
            <h1 className="room-code">{code}</h1>
          </>
        ) : (
          <>
            <h1>The drawing room</h1>
            <p>Pick a word. Draw it. See what everyone made.</p>
          </>
        )}
        {code && peek?.exists && (
          <p>
            {peek.memberCount} of {ROOM_CAP} seats filled
            {peek.hostNickname && ` · Hosted by ${peek.hostNickname}`}
          </p>
        )}
        {code && watching && <p>You’ll watch this round and can draw from the next one.</p>}
      </div>
      <div className="panel entry-panel">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor="nickname">Your nickname</label>
          <input
            id="nickname"
            data-testid={ids.nickname}
            value={nickname}
            maxLength={LIMITS.nicknameMax}
            autoComplete="nickname"
            required
            onChange={(event) => setNickname(event.target.value)}
          />
          <button
            className="primary"
            data-testid={code ? ids.join : ids.create}
            disabled={!ready || !!pending}
          >
            {pending
              ? code
                ? "Joining…"
                : "Creating…"
              : code
                ? watching
                  ? "Join to watch"
                  : "Join room"
                : "Create room"}
          </button>
        </form>
        {!code && (
          <form
            className="stack entry-join"
            onSubmit={(event) => {
              event.preventDefault();
              goToCode();
            }}
          >
            <label htmlFor="room-code">Room code</label>
            <div className="entry-code-row">
              <input
                id="room-code"
                className="code-input"
                data-testid={ids.code}
                value={draftCode}
                maxLength={ROOM_CODE_LENGTH}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
              <button data-testid={ids.join} disabled={!!pending}>
                Join
              </button>
            </div>
          </form>
        )}
        {(error || toast) && (
          <p role="alert" className="error" data-testid={ids.error}>
            {error || toast}
          </p>
        )}
        {connection === "offline" && (
          <div className="stack" data-testid={ids.offline}>
            <p role="status">Couldn’t reach Doodle.</p>
            <button data-testid={ids.retry} onClick={() => retry()}>
              Retry
            </button>
          </div>
        )}
        {code && (
          <a
            href="/"
            data-testid={ids.backHome}
            onClick={(event) => {
              event.preventDefault();
              navigate("/");
            }}
          >
            Back home
          </a>
        )}
      </div>
      {!code && hint.success && (
        <button className="rejoin" data-testid={ids.rejoin} onClick={() => navigate(`/r/${hint.data}`)}>
          Rejoin room <strong>{hint.data}</strong>
        </button>
      )}
    </section>
  );
}

const exitCopy: Record<Exit, { id: string; title: string; detail: string }> = {
  full: { id: ids.roomFull, title: "Room is full", detail: "Try again when someone leaves." },
  locked: { id: ids.roomLocked, title: "Room is locked", detail: "Ask the host to unlock the room to join." },
  missing: {
    id: ids.roomMissing,
    title: "Room not found",
    detail: "Check the code or ask for a fresh invite.",
  },
  kicked: { id: ids.kicked, title: "You were removed", detail: "The host removed you from this room." },
  closed: { id: ids.closed, title: "Room closed", detail: "Head home to start or join another game." },
  otherTab: { id: ids.otherTab, title: "Playing in another tab", detail: "Your seat moved to another tab." },
  takeover: {
    id: ids.takeoverPrompt,
    title: "Play here?",
    detail: "This seat is active in another tab. You can move it here.",
  },
  updated: { id: ids.updated, title: "Doodle was updated", detail: "Reload to get the latest version." },
  ended: {
    id: ids.closed,
    title: "That game ended",
    detail: "This room is no longer open. Join another game or create a new one.",
  },
};

export function ExitScreen({ exit }: { exit: Exit }) {
  const copy = exitCopy[exit];
  const { code, peek } = useRoom((state) => state);
  return (
    <section className="panel exit" data-testid={copy.id}>
      <h1>{copy.title}</h1>
      <p>{copy.detail}</p>
      {exit === "full" && peek?.hostNickname && <p>Hosted by {peek.hostNickname}</p>}
      <div className="actions">
        {(exit === "takeover" || exit === "otherTab") && (
          <button className="primary" data-testid={ids.takeover} onClick={() => retry(true)}>
            Play here
          </button>
        )}
        {(exit === "full" || exit === "locked" || exit === "missing") && (
          <button data-testid={ids.retry} onClick={() => retry()}>
            Try again
          </button>
        )}
        {exit === "ended" && (
          <>
            <button className="primary" data-testid={ids.joinGame} onClick={() => navigate("/")}>
              Join a game
            </button>
            <button data-testid={ids.createGame} onClick={() => navigate("/")}>
              Create a game
            </button>
          </>
        )}
        {exit === "updated" && (
          <button data-testid={ids.reload} onClick={() => location.reload()}>
            Reload
          </button>
        )}
        {exit !== "ended" && (
          <button data-testid={ids.backHome} onClick={() => navigate("/", { roomCode: code ?? undefined })}>
            Back home
          </button>
        )}
      </div>
    </section>
  );
}
